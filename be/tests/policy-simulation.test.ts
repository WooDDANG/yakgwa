import { expect, test } from "vitest";
import { simulatePolicyFiles } from "../src/loaders/policy-release/policy-simulation.js";
import { join } from "node:path";
import { readPolicyFilesFromDirectory } from "../src/loaders/policy-release/policy-files.js";

/**
 * 격리 판정 실행(#323)의 입력 처리. 판정이 MySQL 적재 판정과 같음은
 * `policy-simulation-mysql.test.ts`가 확인한다. 여기 품목은 시험용 가상 품목이다.
 */

const itemCode = "123456789";
/** 슈도에페드린염산염 `amount`mg이 든 220mg 정제. 일본 규정은 유리 염기 환산 비율(10% 기준)로 판정한다(D1). */
const medication = (amount: string) =>
  JSON.stringify({
    catalogSha256: "0".repeat(64),
    productName: "가상 감기약",
    medicationClass: "OTC",
    dosageForm: "tablet",
    maxDaily: { quantity: "4", unit: "tablet" },
    unitTotal: { amount: "220", unit: "mg" },
    ingredients: [
      {
        whoInn: "pseudoephedrine",
        amount,
        amountUnit: "mg",
        basisQuantity: "1",
        basisUnit: "tablet",
        saltForm: "hydrochloride",
      },
    ],
  });

async function policyFiles(amount = "60") {
  const files = new Map(
    [
      ...(await readPolicyFilesFromDirectory(
        join(import.meta.dirname, "../../data/policies")
      )),
    ].filter(([path]) => !path.startsWith("medications/"))
  );
  files.set(`medications/${itemCode}.json`, medication(amount));
  return files;
}

const fixture = {
  id: "cold",
  destination: "JP",
  medications: [{ medicationId: itemCode, quantity: 20, unit: "tablet" }],
};

test("정책 원본 묶음으로 대표 입력을 판정하고 규정 ID로 기준을 가리킨다", async () => {
  const report = simulatePolicyFiles(await policyFiles(), [fixture], "base");
  expect(report).toMatchObject({
    ok: true,
    results: [
      {
        fixtureId: "cold",
        verdict: {
          status: "APPROVAL_REQUIRED",
          medications: [
            {
              medicationId: itemCode,
              status: "APPROVAL_REQUIRED",
              rules: {
                "jp-ephedrine-pseudoephedrine": "APPROVAL_REQUIRED",
                "jp-days-supply-unreviewed": "NO_RESTRICTION_FOUND",
              },
            },
          ],
          questions: [],
        },
        result: { policyCommitSha: "base", policyVersion: "base" },
      },
    ],
  });
});

test("후보 정책에서 지운 규정은 판정에서도 빠진다", async () => {
  const files = await policyFiles();
  files.delete("regulations/JP/jp-ephedrine-pseudoephedrine.json");
  const report = simulatePolicyFiles(files, [fixture]);
  expect(report.ok && report.results[0]!.verdict).toMatchObject({
    status: "NO_RESTRICTION_FOUND",
    medications: [
      { rules: { "jp-days-supply-unreviewed": "NO_RESTRICTION_FOUND" } },
    ],
  });
});

test("적재 검증을 통과하지 못한 정책 원본은 판정하지 않고 파일별 오류를 돌려준다", async () => {
  const files = await policyFiles();
  files.set("regulations/JP/jp-codeine.json", "{");
  files.set("regulations/JP/new.json", JSON.stringify({ ruleType: "x" }));
  const report = simulatePolicyFiles(files, [fixture]);
  expect(report.ok).toBe(false);
  if (report.ok) return;
  expect(
    report.errors.some((e) =>
      e.startsWith("regulations/JP/jp-codeine.json: JSON 해석 실패")
    )
  ).toBe(true);
  expect(
    report.errors.some((e) => e.startsWith("regulations/JP/new.json:"))
  ).toBe(true);
});

test("정책 원본에 없는 품목이나 형식이 틀린 대표 입력은 그 입력만 오류다", async () => {
  const report = simulatePolicyFiles(await policyFiles(), [
    { ...fixture, id: "unknown", medications: [{ medicationId: "987654321" }] },
    {
      ...fixture,
      id: "zero",
      medications: [{ medicationId: itemCode, quantity: 0 }],
    },
    { destination: "JP" },
    fixture,
  ]);
  if (!report.ok) throw new Error(report.errors.join("\n"));
  expect(
    report.results.map(({ fixtureId, verdict }) => [
      fixtureId,
      verdict?.status ?? null,
    ])
  ).toEqual([
    ["unknown", null],
    ["zero", null],
    ["#2", null],
    ["cold", "APPROVAL_REQUIRED"],
  ]);
  expect(report.results[0]).toMatchObject({
    error: "정책 원본에 없는 품목이다: 987654321",
  });
});

test("판정 상태가 같은 기준은 규정 ID 순으로 읽어, 파일 순서와 상관없이 첫 기준의 다음 행동을 쓴다", async () => {
  // 시험용 가상 성분을 금지하는 기준 셋. 다음 행동만 다르다.
  const ids = ["jp-test-tie-c", "jp-test-tie-a", "jp-test-tie-b"];
  const files = await policyFiles();
  for (const id of ids)
    files.set(
      `regulations/JP/${id}.json`,
      JSON.stringify({
        direction: "IMPORT",
        effectiveFrom: "2026-12-06",
        effectiveTo: null,
        target: { type: "INGREDIENTS", ingredients: ["testtieium"] },
        ruleType: "prohibited",
        parameters: {},
        evidence: [
          { sourceId: "ncd-controlled-list", locator: `시험용 ${id} 2` },
          { sourceId: "ncd-application", locator: `시험용 ${id}` },
          { sourceId: "ncd-controlled-list", locator: `시험용 ${id} 1` },
        ],
        nextActions: { PROHIBITED: `${id} 기준의 다음 행동` },
      })
    );
  files.set(
    `medications/${itemCode}.json`,
    JSON.stringify({
      catalogSha256: "0".repeat(64),
      productName: "가상 금지약",
      medicationClass: "OTC",
      dosageForm: "tablet",
      ingredients: [
        {
          whoInn: "testtieium",
          amount: "1",
          amountUnit: "mg",
          basisQuantity: "1",
          basisUnit: "tablet",
        },
      ],
    })
  );
  const assess = (policy: Map<string, string>) => {
    const report = simulatePolicyFiles(policy, [fixture], "base");
    if (!report.ok) throw new Error(report.errors.join("\n"));
    return report.results[0]!;
  };

  const forward = assess(files);
  // 같은 정책 원본을 반대 순서로 읽어도 판정이 같다
  expect(assess(new Map([...files].reverse()))).toEqual(forward);

  const medication = forward.verdict && forward.result.medications[0]!;
  expect(medication).toMatchObject({
    status: "PROHIBITED",
    nextAction: "jp-test-tie-a 기준의 다음 행동",
  });
  expect(
    medication!.rules
      .filter(({ id }) => id.startsWith("jp-test-tie-"))
      .map(({ id, status }) => [id, status])
  ).toEqual([
    ["jp-test-tie-a", "PROHIBITED"],
    ["jp-test-tie-b", "PROHIBITED"],
    ["jp-test-tie-c", "PROHIBITED"],
  ]);
  // 근거는 출처 ID 순, 같으면 위치 순이다
  expect(
    medication!.rules
      .find(({ id }) => id === "jp-test-tie-a")!
      .evidence.map(({ locator }) => locator)
  ).toEqual([
    "시험용 jp-test-tie-a",
    "시험용 jp-test-tie-a 1",
    "시험용 jp-test-tie-a 2",
  ]);
});

test("인용이 있는 근거는 판정 결과의 규칙별 근거에 인용문과 위치를 담고 기존 필드를 유지한다(#450)", async () => {
  const files = await policyFiles("0");
  files.set(
    `medications/${itemCode}.json`,
    JSON.stringify({
      ...JSON.parse(medication("0")),
      destinationClasses: { JP: "OTHER" },
      ingredients: [
        {
          whoInn: "paracetamol",
          amount: "500",
          amountUnit: "mg",
          basisQuantity: "1",
          basisUnit: "tablet",
        },
      ],
    })
  );
  const report = simulatePolicyFiles(files, [fixture], "base");
  if (!report.ok) throw new Error("격리 판정 실행이 실패함");
  const outcome = report.results[0]!;
  if (!("result" in outcome)) throw new Error(outcome.error);
  const rules = outcome.result.medications[0]!.rules;
  const rule = rules.find(({ id }) => id === "jp-days-supply-other");
  expect(rule?.evidence).toContainEqual({
    url: expect.stringContaining("mhlw.go.jp"),
    authority: "일본 후생노동성",
    checkedOn: expect.any(String),
    locator: expect.stringContaining("Other Drugs, Quasi drugs"),
    quote: "Other Drugs, Quasi drugs : Up to 2 month supply",
    quoteLocation: {
      locator: "1. Drugs, Quasi drugs",
      file: "mhlw-personal-import/latest.txt",
      lineStart: 29,
    },
    grade: "official_guidance_en",
    translation: "그 밖의 의약품·의약부외품: 2개월분까지",
    quoteVerification: { verified: true, foundLine: 29 },
  });
  // 인용이 없는 근거는 기존 응답 모양 그대로다
  const plain = rule?.evidence.find(({ quote }) => quote === undefined);
  expect(Object.keys(plain!).sort()).toEqual([
    "authority",
    "checkedOn",
    "locator",
    "url",
  ]);
});

test("규칙의 calculation과 품목의 단위 총중량·염 형태로 비율을 계산해 판정한다(#457)", async () => {
  const files = await policyFiles();
  const path = "regulations/JP/jp-ephedrine-pseudoephedrine.json";
  const regulation = JSON.parse(files.get(path)!);
  regulation.parameters = {
    maximum: 10,
    onExceed: "APPROVAL_REQUIRED",
    calculation: {
      numerator: "FREE_BASE",
      denominator: "UNIT_TOTAL_WEIGHT",
      freeBaseFactors: { pseudoephedrine: { hydrochloride: 0.8192 } },
    },
  };
  files.set(path, JSON.stringify(regulation));
  const actifed = (unitTotal: unknown) =>
    JSON.stringify({
      catalogSha256: "0".repeat(64),
      productName: "가상 액티피드정",
      medicationClass: "OTC",
      maxDaily: { quantity: "4", unit: "tablet" },
      ...(unitTotal ? { unitTotal } : {}),
      ingredients: [
        {
          whoInn: "pseudoephedrine",
          amount: "60",
          amountUnit: "mg",
          basisQuantity: "1",
          basisUnit: "tablet",
          saltForm: "hydrochloride",
        },
      ],
    });
  const statusOf = (report: ReturnType<typeof simulatePolicyFiles>) =>
    report.ok &&
    (report.results[0]!.verdict as { medications: { rules: object }[] })
      .medications[0]!.rules;
  files.set(
    `medications/${itemCode}.json`,
    actifed({ amount: "220", unit: "mg" })
  );
  expect(statusOf(simulatePolicyFiles(files, [fixture]))).toMatchObject({
    "jp-ephedrine-pseudoephedrine": "APPROVAL_REQUIRED",
  });
  files.set(`medications/${itemCode}.json`, actifed(null));
  expect(statusOf(simulatePolicyFiles(files, [fixture]))).toMatchObject({
    "jp-ephedrine-pseudoephedrine": "UNKNOWN",
  });
});
