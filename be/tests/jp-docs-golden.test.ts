import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import {
  buildMfdsCatalog,
  mfdsCatalogFiles,
} from "../src/loaders/mfds-catalog.js";
import {
  parsePolicyFiles,
  readPolicyFilesFromDirectory,
} from "../src/loaders/policy-release/policy-files.js";
import {
  assessForComparison,
  catalogAssessmentData,
  itemUnit,
} from "../src/loaders/policy-release/policy-comparison.js";
import { policyAssessmentBatch } from "../src/loaders/policy-release/policy-simulation.js";

/**
 * 문서 폴더(`yakgwa_docs`)의 골든 케이스를 실제 정책 원본과 엔진에 대어 보는 회귀 시험이다.
 *
 * 주의: 이 골든은 확정 규칙(`curated_rules`)에서 만든 것이라 독립 정답이 아니다. 규칙과 구현이 서로
 * 어긋나지 않는지 보는 용도이고, 독립 정답 세트(#459)를 대신하지 않는다.
 * `YAKGWA_SOURCE_DOCS_DIR`(문서 폴더 경로)를 주지 않으면 건너뛴다.
 */
const docsDir = process.env.YAKGWA_SOURCE_DOCS_DIR;

interface GoldenCase {
  case_id: string;
  expected_verdict: string;
  input: {
    item_seq?: string;
    quantity?: number;
    unit?: string;
    carrier: string;
  };
}

/** 문서의 판정 어휘(D20)를 엔진의 판정 상태와 필요 절차로 옮긴다. */
const verdictMap: Record<string, { status: string; procedures?: string[] }> = {
  ALLOWED: { status: "NO_RESTRICTION_FOUND" },
  PROHIBITED: { status: "PROHIBITED" },
  REQUIRES_REVIEW: { status: "UNKNOWN" },
  PERMIT_REQUIRED: {
    status: "APPROVAL_REQUIRED",
    // 마약은 마약 수입 허가, 각성제원료(슈도에페드린 등)는 각성제원료 수입 허가다.
    procedures: [
      "NARCOTICS_IMPORT_PERMIT",
      "STIMULANT_RAW_MATERIALS_IMPORT_PERMIT",
    ],
  },
  IMPORT_CONFIRMATION_REQUIRED: {
    status: "APPROVAL_REQUIRED",
    procedures: ["IMPORT_CONFIRMATION"],
  },
};

/**
 * 문서와 구현이 어긋나는 것으로 알려진 케이스. 이유를 적고, 어긋남이 사라지면 이 목록에서 뺀다.
 * - 입력(품목)을 만들 수 없는 케이스(주사제, 성분명 직접 입력, 대리 휴대)는 엔진 입력이 달라 제외한다.
 */
const knownMismatch: Record<string, string> = {
  G05_actifed_syrup_pseudoephedrine_under_10pct:
    "액체 농도는 총량 기준이 없으면 판단 보류(문서는 허용)",
  G06_cophu_syrup_dihydrocodeine_under_1pct:
    "액체 농도는 총량 기준이 없으면 판단 보류(문서는 허용)",
};

describe("문서 골든 회귀(독립 정답 아님)", () => {
  if (!docsDir) {
    test.skip("YAKGWA_SOURCE_DOCS_DIR가 없어 건너뜀", () => {});
    return;
  }
  const golden = JSON.parse(
    readFileSync(join(docsDir!, "golden", "jp_carry_golden.json"), "utf8")
  ) as { cases: GoldenCase[] };
  const csv = (name: string) =>
    readFileSync(join(resolve(docsDir!), "normalized", name), "utf8");
  const [products, ingredients, productIngredients, dosage] =
    mfdsCatalogFiles.map(csv);
  const items = buildMfdsCatalog({
    products: products!,
    ingredients: ingredients!,
    productIngredients: productIngredients!,
    dosage: dosage!,
  });
  const files = readPolicyFilesFromDirectory(resolve("../data/policies"));

  const runnable = golden.cases.filter(
    (c) => c.input.item_seq && c.input.carrier === "self" && c.input.quantity
  );

  test("엔진으로 돌릴 수 있는 케이스가 있다", () => {
    expect(runnable.length).toBeGreaterThanOrEqual(10);
  });

  for (const c of runnable) {
    const run = knownMismatch[c.case_id] ? test.fails : test;
    run(`${c.case_id}: ${c.expected_verdict}`, async () => {
      const set = parsePolicyFiles(await files);
      const batch = policyAssessmentBatch(set, "JP", "golden");
      const item = items.get(c.input.item_seq!);
      expect(
        item,
        `${c.input.item_seq} 품목이 카탈로그에 있어야 한다`
      ).toBeDefined();
      const data = catalogAssessmentData(item!, batch.policy);
      // 문서의 단위(tablet·unit·mL)는 품목의 식약처 포장 단위(정·개 등)로 옮겨 쓴다.
      // 외용제의 개수 기준은 "개" 단위로 센다(문서 골든은 `unit`이라 적는다).
      const external = data.dosageForm === "topical";
      const unit = external ? "개" : itemUnit(item!);
      const outcome = assessForComparison(
        { medicationId: item!.itemCode, quantity: c.input.quantity!, unit },
        data
      );
      const expected = verdictMap[c.expected_verdict]!;
      expect(outcome.status).toBe(expected.status);
      if (expected.procedures) {
        expect(
          outcome.procedures.some((type) => expected.procedures!.includes(type))
        ).toBe(true);
      }
    });
  }
});
