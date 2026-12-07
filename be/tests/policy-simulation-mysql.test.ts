import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { assessmentResult } from "../src/dto/assessment.dto.js";
import { loadPolicyRelease } from "../src/loaders/policy-release/load-policy-release.js";
import {
  simulatePolicyFiles,
  type SimulationFixture,
} from "../src/loaders/policy-release/policy-simulation.js";
import { createPolicyReleaseStore } from "../src/repositories/policy-release.js";
import { withTestPrisma } from "./support/mysql.js";
import {
  composePolicyApp,
  loadRepositoryPolicy,
  testDatabaseUrl,
  type TestMedication,
} from "./support/policy-mysql.js";

/**
 * 격리 판정 실행(#323)이 MySQL에 적재한 정책 버전의 판정과 같은 결과를 내는지 확인한다.
 * 같은 정책 원본 커밋을 MySQL에 적재해 판정 API로 판정하고, 같은 파일을 DB 없이 판정한 결과와 비교한다.
 *
 * 두 경로의 차이는 식별자뿐이다. 격리 실행은 품목을 품목기준코드, 기준을 규정 ID, 정책 버전을 커밋으로
 * 가리키므로 적재본의 ID로 바꿔 비교한다. 두 경로는 기준을 같은 순서(규정 ID 순, #333)로 읽으므로
 * 배열 순서까지 비교한다. 대표 다음 행동이 기준 순서에 따라 달라지는 입력(판정 상태가 같은 기준
 * 여럿이 서로 다른 다음 행동을 정함)도 쓴다.
 */

/**
 * 판정 상태가 같은 시험용 기준 넷. 모두 시험용 가상 성분을 금지하고 다음 행동만 다르다.
 * 규정 ID에 실행마다 다른 값을 넣어 규정 버전 ID(UUID)가 실행마다 새로 정해지게 한다.
 * 정책 원본에는 규정 ID 순서와 다른 순서로 넣는다.
 */
const tieKey = randomUUID().slice(0, 8);
const tiedIngredient = `testtieium${tieKey}`;
const tiedRegulationIds = ["d", "b", "a", "c"].map(
  (suffix) => `jp-test-tie-${tieKey}-${suffix}`
);
const tiedNextAction = (id: string) => `${id} 기준의 다음 행동`;
const tiedRegulationFiles = Object.fromEntries(
  tiedRegulationIds.map((id) => [
    `regulations/JP/${id}.json`,
    JSON.stringify({
      direction: "IMPORT",
      effectiveFrom: "2026-12-06",
      effectiveTo: null,
      target: { type: "INGREDIENTS", ingredients: [tiedIngredient] },
      ruleType: "prohibited",
      parameters: {},
      evidence: [{ sourceId: "ncd-controlled-list", locator: `시험용 ${id}` }],
      nextActions: { PROHIBITED: tiedNextAction(id) },
    }),
  ])
);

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
  // 판정 상태가 같은 시험용 기준 넷이 모두 적용된다
  tied: tablet(tiedIngredient, "1"),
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
    id: "tied-prohibited-rules",
    destination: "JP",
    medications: [{ name: "tied", quantity: 10, unit: "tablet" }],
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

let policy: Awaited<ReturnType<typeof loadRepositoryPolicy>>;

beforeAll(async () => {
  if (!testDatabaseUrl) return;
  policy = await loadRepositoryPolicy(testDatabaseUrl, {
    medications,
    files: tiedRegulationFiles,
  });
}, 120_000);

afterAll(async () => {
  await policy?.close();
});

/** 판정 API로 대표 입력을 판정한다. 판정 세션 ID는 판정마다 다르므로 뺀다. */
async function assessLoaded(assess: typeof policy.assess, fixture: Fixture) {
  const result = await assess(request(fixture, policy.medicationId));
  delete result.sessionId;
  return result;
}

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
      const loaded = await assessLoaded(policy.assess, fixture);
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
      // 기준·근거·질문의 배열 순서까지 같아야 한다
      expect(
        assessmentResult.parse(replaceIds(isolated, ids)),
        fixture.id
      ).toEqual(loaded);
    }

    // 판정 상태가 같은 기준 넷은 규정 ID 순으로 읽고, 대표 다음 행동은 첫 기준의 것이다
    // (판정 API의 결과는 위에서 이 결과와 같음을 확인했다)
    const tied = simulated.results.find(
      ({ fixtureId }) => fixtureId === "tied-prohibited-rules"
    );
    const tiedMedication = tied?.verdict ? tied.result.medications[0] : null;
    const sortedIds = tiedRegulationIds.toSorted();
    expect(
      tiedMedication?.rules
        .filter(({ id }) => tiedRegulationIds.includes(id))
        .map(({ id, status, nextAction }) => ({ id, status, nextAction }))
    ).toEqual(
      sortedIds.map((id) => ({
        id,
        status: "PROHIBITED",
        nextAction: tiedNextAction(id),
      }))
    );
    expect(tiedMedication?.nextAction).toBe(tiedNextAction(sortedIds[0]!));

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
      "tied-prohibited-rules": "PROHIBITED",
      "destination-without-regulations": "UNKNOWN",
    });
  },
  120_000
);

test.skipIf(!testDatabaseUrl)(
  "같은 정책 커밋을 다시 적재해도 다음 행동까지 같은 판정을 낸다",
  async () => {
    const first = [];
    for (const fixture of fixtures)
      first.push(await assessLoaded(policy.assess, fixture));

    // 같은 커밋을 다른 서비스 환경에 다시 적재하고, 새 실행본으로 판정한다
    const environment = randomUUID();
    const reloaded = await withTestPrisma((prisma) =>
      loadPolicyRelease(createPolicyReleaseStore(prisma), {
        commitSha: policy.commitSha,
        files: policy.files,
        environment,
      })
    );
    expect(reloaded.id).toBe(policy.release.id);
    const app = composePolicyApp(
      testDatabaseUrl!,
      environment,
      policy.commitSha
    );
    try {
      for (const [index, fixture] of fixtures.entries())
        expect(await assessLoaded(app.assess, fixture), fixture.id).toEqual(
          first[index]
        );
    } finally {
      await app.close();
    }
  },
  120_000
);
