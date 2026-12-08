import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import type { AssessmentSelection } from "../src/entity/assessment.js";
import {
  parsePolicyFiles,
  readPolicyFilesFromDirectory,
} from "../src/loaders/policy-release/policy-files.js";
import { policyAssessmentBatch } from "../src/loaders/policy-release/policy-simulation.js";
import { assessSelection } from "../src/policies/assessment.js";
import { classifyIngredients } from "../src/policies/classify.js";

const policyRoot = fileURLToPath(
  new URL("../../data/policies", import.meta.url)
);
const json = (value: unknown) => JSON.stringify(value, null, 2);

async function japan() {
  const policy = parsePolicyFiles(
    await readPolicyFilesFromDirectory(policyRoot)
  );
  return { policy, batch: policyAssessmentBatch(policy, "JP", "test-sha") };
}

function selectionOf(
  batch: Awaited<ReturnType<typeof japan>>["batch"],
  itemCode: string,
  mutate: (
    ingredients: { whoInn: string; ingredientId: string }[]
  ) => void = () => {}
): [AssessmentSelection, ...AssessmentSelection[]] {
  const medication = structuredClone(batch.medications.get(itemCode)!);
  mutate(medication.ingredients);
  return [
    {
      input: { medicationId: itemCode, quantity: 1, unit: "tablet" },
      data: { ...medication, ...batch.policy },
    },
  ];
}

test("정책 데이터의 분류 목록으로 성분별 분류 코드와 향정 종별, 근거를 정한다", async () => {
  const { batch } = await japan();
  const [{ data }] = selectionOf(batch, "202200407");
  const result = classifyIngredients({
    ingredients: [
      ...data.ingredients,
      { ...data.ingredients[0], ingredientId: "zolpidem", whoInn: "zolpidem" },
      { ...data.ingredients[0], ingredientId: "morphine", whoInn: "morphine" },
    ],
    ingredientClassificationList: data.ingredientClassificationList,
  });
  expect(result.find((c) => c.whoInn === "zolpidem")).toMatchObject({
    code: "PSYCHOTROPIC",
    schedule: "P3",
  });
  expect(
    result.find((c) => c.whoInn === "zolpidem")!.basis.length
  ).toBeGreaterThan(0);
  expect(result.find((c) => c.whoInn === "morphine")).toMatchObject({
    code: "NARCOTIC",
    schedule: null,
  });
});

test("저장소 품목의 성분은 모두 일본 분류 목록으로 분류된다", async () => {
  const { batch } = await japan();
  for (const itemCode of batch.medications.keys()) {
    const [{ data }] = selectionOf(batch, itemCode);
    const unclassified = classifyIngredients(data).filter(
      ({ code }) => code === "UNCLASSIFIABLE"
    );
    expect(unclassified, itemCode).toEqual([]);
  }
});

test("분류 목록이 없는 목적지는 분류 단계를 적용하지 않는다", () => {
  expect(
    classifyIngredients({
      ingredients: [
        {
          ingredientId: "x",
          whoInn: "x",
          amount: null,
          amountUnit: null,
          basisQuantity: "1",
          basisUnit: "tablet",
        },
      ],
      ingredientClassificationList: null,
    })
  ).toEqual([]);
});

test("분류할 수 없는 성분이 있으면 그 품목은 판단 보류가 되고 목록의 성분은 영향이 없다", async () => {
  const { batch } = await japan();
  const baseline = assessSelection(selectionOf(batch, "202200407"));
  expect(baseline.medications[0].status).not.toBe("UNKNOWN");

  const result = assessSelection(
    selectionOf(batch, "202200407", (ingredients) => {
      ingredients[0] = {
        ...ingredients[0],
        whoInn: "unmapped-inn",
        ingredientId: "unmapped-inn",
      };
    })
  );
  expect(result.medications[0].status).toBe("UNKNOWN");
});

test("분류할 수 없는 성분이 있어도 금지 판정은 판단 보류보다 우선한다", async () => {
  const { batch } = await japan();
  const result = assessSelection(
    selectionOf(batch, "202200407", (ingredients) => {
      ingredients.push({
        ...ingredients[0],
        whoInn: "unmapped-inn",
        ingredientId: "unmapped-inn",
      });
      ingredients.push({
        ...ingredients[0],
        whoInn: "metamfetamine",
        ingredientId: "metamfetamine",
      });
    })
  );
  expect(result.medications[0].status).toBe("PROHIBITED");
});

test("분류 목록 파일은 향정 종별이 PSYCHOTROPIC에만 있어야 한다", () => {
  const entry = (code: string, schedule?: string) => ({
    code,
    ...(schedule ? { schedule } : {}),
    basis: [{ sourceId: "jp-mhlw", locator: "별표" }],
  });
  const files = (ingredients: Record<string, unknown>) =>
    new Map([
      ["release.json", json({ reviewedOn: "2026-12-04" })],
      [
        "sources/jp-mhlw.json",
        json({
          authority: "가상 기관",
          url: "https://example.test/jp",
          snapshot: {
            sha256: "b".repeat(64),
            capturedAt: "2026-12-04T00:00:00.000Z",
            location: "snapshots/jp-mhlw.html",
          },
        }),
      ],
      ["ingredient-classifications/JP.json", json({ ingredients })],
    ]);
  expect(
    parsePolicyFiles(
      files({ zolpidem: entry("PSYCHOTROPIC", "P3"), x: entry("NARCOTIC") })
    ).classifications.JP
  ).toMatchObject({
    zolpidem: { code: "PSYCHOTROPIC", schedule: "P3" },
    x: { code: "NARCOTIC", schedule: null },
  });
  expect(() =>
    parsePolicyFiles(files({ zolpidem: entry("PSYCHOTROPIC") }))
  ).toThrow(/schedule/);
  expect(() => parsePolicyFiles(files({ x: entry("NARCOTIC", "P1") }))).toThrow(
    /schedule/
  );
  const unknownSource = files({ x: entry("NARCOTIC") });
  unknownSource.set(
    "ingredient-classifications/JP.json",
    json({
      ingredients: {
        x: { code: "NARCOTIC", basis: [{ sourceId: "nope", locator: "a" }] },
      },
    })
  );
  expect(() => parsePolicyFiles(unknownSource)).toThrow(/nope/);
});
