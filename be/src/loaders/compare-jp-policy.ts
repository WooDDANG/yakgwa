import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  parsePolicyFiles,
  readPolicyFilesAtCommit,
  readPolicyFilesFromDirectory,
} from "./policy-release/policy-files.js";
import {
  assessForComparison,
  comparisonScenarios,
  compareCatalog,
  itemUnit,
  scenarioInput,
} from "./policy-release/policy-comparison.js";
import { policyAssessmentBatch } from "./policy-release/policy-simulation.js";
import { buildMfdsCatalog, mfdsCatalogFiles } from "./mfds-catalog.js";
import type { CatalogItem } from "../entity/catalog.js";

// 일본 규정 교체 전후 판정 비교(#461). DB·네트워크 없이, 식약처 정규화 CSV 폴더(`db:import:mfds`와 같은 4종)를
// 같은 변환 코드(`buildMfdsCatalog`)로 읽어 카탈로그 품목 전체를 교체 전(`--baseline` 커밋의 정책 원본)과
// 교체 후(작업 트리의 정책 원본)로 판정하고, 차이를 JSON으로 낸다.
//   tsx src/loaders/compare-jp-policy.ts --catalog <CSV 폴더> --baseline <커밋> --json <출력 파일>
const { values } = parseArgs({
  options: {
    catalog: { type: "string" },
    baseline: { type: "string" },
    policies: { type: "string", default: "../data/policies" },
    json: { type: "string" },
  },
});
if (!values.catalog || !values.baseline || !values.json) {
  throw new Error("--catalog, --baseline, --json을 지정하세요.");
}

const [products, ingredients, productIngredients, dosage] = await Promise.all(
  mfdsCatalogFiles.map((name) =>
    readFile(join(resolve(values.catalog!), name), "utf8")
  )
);
const items = buildMfdsCatalog({
  products: products!,
  ingredients: ingredients!,
  productIngredients: productIngredients!,
  dosage: dosage!,
});

const before = await readPolicyFilesAtCommit(process.cwd(), values.baseline);
const afterFiles = await readPolicyFilesFromDirectory(
  resolve(values.policies!)
);
const sets = {
  before: parsePolicyFiles(before.files),
  after: parsePolicyFiles(afterFiles),
};
const batches = {
  before: policyAssessmentBatch(sets.before, "JP", before.commitSha),
  after: policyAssessmentBatch(sets.after, "JP", "working-tree"),
};

const isNormal = (item: CatalogItem) => item.permitStatus === "정상";
const policies = {
  before: batches.before.policy,
  after: batches.after.policy,
};
const all = compareCatalog(items.values(), policies);
const normal = compareCatalog(items.values(), policies, undefined, isNormal);

// 기존 일본 데모 품목(정책 원본의 품목)은 교체 전·후 각자의 품목 데이터로 판정한다.
const demos: {
  itemCode: string;
  productName: string;
  scenarios: Record<string, { before: unknown; after: unknown }>;
}[] = [];
for (const [itemCode, afterMedication] of batches.after.medications) {
  const beforeMedication = batches.before.medications.get(itemCode);
  if (!beforeMedication) continue;
  const scenarios: Record<string, { before: unknown; after: unknown }> = {};
  for (const scenario of comparisonScenarios) {
    const afterData = { ...afterMedication, ...batches.after.policy };
    const beforeData = { ...beforeMedication, ...batches.before.policy };
    const unit = afterData.maxDaily?.unit ?? "tablet";
    const input = scenarioInput(itemCode, afterData, unit, scenario);
    scenarios[scenario.id] = {
      before: {
        quantity: input.quantity,
        ...assessForComparison(input, beforeData),
      },
      after: {
        quantity: input.quantity,
        ...assessForComparison(input, afterData),
      },
    };
  }
  demos.push({ itemCode, productName: afterMedication.productName, scenarios });
}

await writeFile(
  values.json,
  JSON.stringify(
    {
      baseline: before.commitSha,
      items: items.size,
      normalItems: [...items.values()].filter(isNormal).length,
      scenarios: comparisonScenarios,
      all,
      normal,
      demos,
    },
    null,
    2
  ) + "\n"
);
console.info(
  `품목 ${items.size}개(정상 ${[...items.values()].filter(isNormal).length}개), 시나리오 ${comparisonScenarios.length}개를 비교했습니다. 단위 예: ${itemUnit([...items.values()][0]!)}`
);
