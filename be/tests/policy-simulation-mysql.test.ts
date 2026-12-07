import { afterAll, beforeAll, expect, test } from "vitest";
import { assessmentResult } from "../src/dto/assessment.dto.js";
import {
  simulatePolicyFiles,
  type SimulationFixture,
} from "../src/loaders/policy-release/policy-simulation.js";
import { withTestPrisma } from "./support/mysql.js";
import {
  loadRepositoryPolicy,
  testDatabaseUrl,
  type TestMedication,
} from "./support/policy-mysql.js";

/**
 * 격리 판정 실행(#323)이 MySQL에 적재한 정책 버전의 판정과 같은 결과를 내는지 확인한다.
 * 같은 정책 원본 커밋을 MySQL에 적재해 판정 API로 판정하고, 같은 파일을 DB 없이 판정한 결과와 비교한다.
 *
 * 두 경로의 차이는 식별자뿐이다. 격리 실행은 품목을 품목기준코드, 기준을 규정 ID, 정책 버전을 커밋으로
 * 가리키므로 적재본의 ID로 바꿔 비교한다. 적재본은 기준을 규정 버전 ID(UUID) 순으로 주므로 배열 순서는
 * 비교하지 않는다. 그래서 대표 다음 행동이 기준 순서에 따라 달라지는 입력(같은 상태의 기준 둘이 서로
 * 다른 다음 행동을 정함)은 쓰지 않는다.
 */

const tablet = (
  whoInn: string,
  amount: string | null,
  fields: Partial<TestMedication> = {}
): TestMedication => ({
  medicationClass: "OTC",
  ingredients: [
    {
      whoInn,
      amount,
      amountUnit: amount === null ? null : "mg",
      basisQuantity: "1",
      basisUnit: "tablet",
    },
  ],
  ...fields,
});

const medications: Record<string, TestMedication> = {
  // 함유 비율 기준(초과)과 며칠분 기준(검토하지 않은 목적지 분류, 허가 최대 용량)
  cold: tablet("pseudoephedrine", null, {
    ingredients: [
      {
        whoInn: "pseudoephedrine",
        amount: null,
        amountUnit: null,
        basisQuantity: "1.000",
        basisUnit: "tablet",
        percentage: "12.50",
      },
    ],
    maxDaily: { quantity: "4.0", unit: "tablet" },
  }),
  // 같은 성분 두 품목의 합계가 휴대 한도를 넘는다
  sleepA: tablet("alprazolam", "0.5", {
    maxDaily: { quantity: "6", unit: "tablet" },
  }),
  sleepB: tablet("alprazolam", "0.50", {
    maxDaily: { quantity: "6", unit: "tablet" },
  }),
  // 여행자 1일 복용량을 묻는 며칠분 기준
  prescribed: tablet("loxoprofen", "60", {
    destinationClasses: { JP: "PRESCRIPTION_CATEGORY" },
  }),
  banned: tablet("metamfetamine", "5", {
    medicationClass: "PRESCRIPTION",
    maxDaily: { quantity: "2", unit: "tablet" },
  }),
};

type Fixture = Omit<SimulationFixture, "medications"> & {
  medications: { name: string; quantity?: number; unit?: string }[];
  /** 품목 이름 → 1일 복용량 답 */
  dailyDose?: Record<string, number | "dontKnow">;
};

const fixtures: Fixture[] = [
  {
    id: "cold-over-concentration",
    destination: "JP",
    medications: [{ name: "cold", quantity: 100, unit: "tablet" }],
  },
  {
    id: "alprazolam-total-over-limit",
    destination: "JP",
    medications: [
      { name: "sleepA", quantity: 100, unit: "tablet" },
      { name: "sleepB", quantity: 60, unit: "tablet" },
    ],
  },
  {
    id: "prescribed-asks-daily-dose",
    destination: "JP",
    medications: [{ name: "prescribed", quantity: 40, unit: "tablet" }],
  },
  {
    id: "prescribed-answered",
    destination: "JP",
    medications: [{ name: "prescribed", quantity: 40, unit: "tablet" }],
    dailyDose: { prescribed: 1 },
  },
  {
    id: "prescribed-dont-know",
    destination: "JP",
    medications: [{ name: "prescribed", quantity: 40, unit: "tablet" }],
    dailyDose: { prescribed: "dontKnow" },
  },
  {
    id: "prohibited-without-quantity",
    destination: "JP",
    medications: [{ name: "banned" }],
  },
  {
    id: "destination-without-regulations",
    destination: "US",
    medications: [{ name: "cold", quantity: 10, unit: "tablet" }],
  },
];

/** 품목을 id(name)로 가리킨 대표 입력 */
function request(fixture: Fixture, id: (name: string) => string) {
  return {
    destination: fixture.destination,
    medications: fixture.medications.map(({ name, ...rest }) => ({
      medicationId: id(name),
      ...rest,
    })),
    answers: Object.entries(fixture.dailyDose ?? {}).map(([name, dose]) => ({
      questionId: `medication.dailyDose:${id(name)}`,
      ...(dose === "dontKnow"
        ? { dontKnow: true as const }
        : { value: { amount: dose } }),
    })),
  };
}

/** 문자열 값을 모두 바꾼다. 질문 ID(`<fieldId>:<medicationId>`)는 품목 부분만 바꾼다. */
function replaceIds(value: unknown, ids: ReadonlyMap<string, string>): unknown {
  if (typeof value === "string") {
    if (ids.has(value)) return ids.get(value);
    const [field, subject] = value.split(":");
    if (subject !== undefined && ids.has(subject))
      return `${field}:${ids.get(subject)}`;
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => replaceIds(item, ids));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, replaceIds(item, ids)])
    );
  return value;
}

/** 배열 순서와 키 순서를 무시하는 비교용 값 */
function canonical(value: unknown): unknown {
  if (Array.isArray(value))
    return value
      .map(canonical)
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)])
    );
  return value;
}

let policy: Awaited<ReturnType<typeof loadRepositoryPolicy>>;

beforeAll(async () => {
  if (!testDatabaseUrl) return;
  policy = await loadRepositoryPolicy(testDatabaseUrl, { medications });
}, 120_000);

afterAll(async () => {
  await policy?.close();
});

test.skipIf(!testDatabaseUrl)(
  "격리 판정 실행은 MySQL에 적재한 정책 버전의 판정 API와 같은 판정을 낸다",
  async () => {
    // 격리 실행의 식별자(품목기준코드·규정 ID·커밋) → 적재본의 식별자
    const ids = new Map<string, string>([
      [`release:${policy.commitSha}`, policy.release.id],
    ]);
    await withTestPrisma(async (prisma) => {
      const [releaseMedications, releaseRegulations] = await Promise.all([
        prisma.releaseMedication.findMany({
          where: { policyReleaseId: policy.release.id },
          select: { medicationId: true, medicationVersionId: true },
        }),
        prisma.releaseRegulation.findMany({
          where: { policyReleaseId: policy.release.id },
          select: {
            regulationVersionId: true,
            regulationVersion: { select: { regulationId: true } },
          },
        }),
      ]);
      for (const name of Object.keys(medications)) {
        const medicationId = policy.medicationId(name);
        ids.set(policy.itemCode(name), medicationId);
        const version = releaseMedications.find(
          (row) => row.medicationId === medicationId
        );
        ids.set(
          `version:${policy.itemCode(name)}`,
          version!.medicationVersionId
        );
      }
      for (const row of releaseRegulations)
        ids.set(row.regulationVersion.regulationId, row.regulationVersionId);
    });

    const simulated = simulatePolicyFiles(
      policy.files,
      fixtures.map((fixture) => ({
        id: fixture.id,
        ...request(fixture, policy.itemCode),
      })),
      policy.commitSha
    );
    if (!simulated.ok) throw new Error(simulated.errors.join("\n"));

    for (const [index, fixture] of fixtures.entries()) {
      const outcome = simulated.results[index]!;
      if (outcome.verdict === null) throw new Error(outcome.error);
      // 판정 세션 ID는 판정 API에만 있다
      const loaded = await policy.assess(request(fixture, policy.medicationId));
      delete loaded.sessionId;
      // 격리 실행은 정책 버전을 커밋으로, 품목 데이터 버전을 품목기준코드로 적는다
      const isolated = {
        ...outcome.result,
        policyVersion: `release:${outcome.result.policyVersion}`,
        medicationDataVersion: `version:${outcome.result.medicationDataVersion}`,
        medications: outcome.result.medications.map((medication) => ({
          ...medication,
          medicationDataVersion: `version:${medication.medicationDataVersion}`,
        })),
      };
      expect(
        canonical(assessmentResult.parse(replaceIds(isolated, ids))),
        fixture.id
      ).toEqual(canonical(loaded));
    }

    // 대표 입력이 판정 상태를 고루 거치는지(비교가 빈 판정만 보지 않도록)
    expect(
      Object.fromEntries(
        simulated.results.map((outcome) => [
          outcome.fixtureId,
          outcome.verdict?.status,
        ])
      )
    ).toEqual({
      "cold-over-concentration": "APPROVAL_REQUIRED",
      "alprazolam-total-over-limit": "APPROVAL_REQUIRED",
      "prescribed-asks-daily-dose": "UNKNOWN",
      "prescribed-answered": "APPROVAL_REQUIRED",
      "prescribed-dont-know": "UNKNOWN",
      "prohibited-without-quantity": "PROHIBITED",
      "destination-without-regulations": "UNKNOWN",
    });
  },
  120_000
);
