import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import {
  buildMfdsCatalog,
  mfdsCatalogFiles,
} from "../src/loaders/mfds-catalog.js";
import {
  parsePolicyFiles,
  readPolicyFilesFromDirectory,
} from "../src/loaders/policy-release/policy-files.js";
import { catalogAssessmentData } from "../src/loaders/policy-release/policy-comparison.js";
import { policyAssessmentBatch } from "../src/loaders/policy-release/policy-simulation.js";

const fixture = new URL("./fixtures/mfds-catalog/", import.meta.url);
const policyRoot = fileURLToPath(
  new URL("../../data/policies", import.meta.url)
);

async function catalog() {
  const [products, ingredients, productIngredients, dosage] = await Promise.all(
    mfdsCatalogFiles.map((name) => readFile(new URL(name, fixture), "utf8"))
  );
  return buildMfdsCatalog({
    products: products!,
    ingredients: ingredients!,
    productIngredients: productIngredients!,
    dosage: dosage!,
  });
}

async function policy() {
  const parsed = parsePolicyFiles(
    await readPolicyFilesFromDirectory(policyRoot)
  );
  return policyAssessmentBatch(parsed, "JP", "test-sha").policy;
}

test("카탈로그 품목을 일본 판정 입력으로 바꾼다", async () => {
  const items = [...(await catalog()).values()];
  const jp = await policy();
  for (const item of items) {
    const data = catalogAssessmentData(item, jp);
    expect(data.destinationClasses).toEqual({
      JP:
        data.medicationClass === "PRESCRIPTION"
          ? "PRESCRIPTION_CATEGORY"
          : "OTHER",
    });
    for (const ingredient of data.ingredients) {
      // INN을 모르는 성분도 성분 ID는 있어야 판정 입력이 된다
      expect(ingredient.ingredientId).not.toBe("");
    }
  }
});
