import { expect, test } from "vitest";
import { simulatePolicyFiles } from "../src/loaders/policy-release/policy-simulation.js";
import { join } from "node:path";
import { readPolicyFilesFromDirectory } from "../src/loaders/policy-release/policy-files.js";

/**
 * 격리 판정 실행(#323)의 입력 처리. 판정이 MySQL 적재 판정과 같음은
 * `policy-simulation-mysql.test.ts`가 확인한다. 여기 품목은 시험용 가상 품목이다.
 */

const itemCode = "123456789";
const medication = (percentage: string) =>
  JSON.stringify({
    catalogSha256: "0".repeat(64),
    productName: "가상 감기약",
    medicationClass: "OTC",
    maxDaily: { quantity: "4", unit: "tablet" },
    ingredients: [
      {
        whoInn: "pseudoephedrine",
        amount: null,
        amountUnit: null,
        basisQuantity: "1",
        basisUnit: "tablet",
        percentage,
      },
    ],
  });

async function policyFiles(percentage = "12") {
  const files = new Map(
    [
      ...(await readPolicyFilesFromDirectory(
        join(import.meta.dirname, "../../data/policies")
      )),
    ].filter(([path]) => !path.startsWith("medications/"))
  );
  files.set(`medications/${itemCode}.json`, medication(percentage));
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
