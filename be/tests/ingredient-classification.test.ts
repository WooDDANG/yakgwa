import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import type { AssessmentSelection } from "../src/entity/assessment.js";
import {
  parsePolicyFiles,
  readPolicyFilesFromDirectory,
} from "../src/loaders/policy-release/policy-files.js";
import { policyAssessmentBatch } from "../src/loaders/policy-release/policy-simulation.js";
import {
  assessSelection,
  medicationStatus,
} from "../src/policies/assessment.js";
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
    code: "P",
    schedule: "P3",
  });
  expect(
    result.find((c) => c.whoInn === "zolpidem")!.basis.length
  ).toBeGreaterThan(0);
  expect(result.find((c) => c.whoInn === "morphine")).toMatchObject({
    code: "N",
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
        whoInn: "",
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
        whoInn: "",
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

test("분류 목록 파일은 향정 종별이 P(향정)에만 있어야 한다", () => {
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
    parsePolicyFiles(files({ zolpidem: entry("P", "P3"), x: entry("N") }))
      .classifications.JP
  ).toMatchObject({
    zolpidem: { code: "P", schedule: "P3" },
    x: { code: "N", schedule: null },
  });
  expect(() => parsePolicyFiles(files({ zolpidem: entry("P") }))).toThrow(
    /schedule/
  );
  expect(() => parsePolicyFiles(files({ x: entry("N", "P1") }))).toThrow(
    /schedule/
  );
  const unknownSource = files({ x: entry("N") });
  unknownSource.set(
    "ingredient-classifications/JP.json",
    json({
      ingredients: {
        x: { code: "N", basis: [{ sourceId: "nope", locator: "a" }] },
      },
    })
  );
  expect(() => parsePolicyFiles(unknownSource)).toThrow(/nope/);
});

test("분류 불가 성분이 있으면 결합 우선순위는 금지 > 분류 불가(판단 보류) > 승인 필요 > 제한 없음이다", async () => {
  const { batch } = await japan();
  const [{ data }] = selectionOf(batch, "202200407", (ingredients) => {
    ingredients[0] = {
      ...ingredients[0],
      whoInn: "",
      ingredientId: "unmapped-inn",
    };
  });
  const rule = (
    status: "PROHIBITED" | "APPROVAL_REQUIRED" | "NO_RESTRICTION_FOUND"
  ) => ({ targetType: "ALL" as const, targetIngredientIds: [], status });
  expect(
    medicationStatus(data, [rule("PROHIBITED"), rule("APPROVAL_REQUIRED")])
  ).toBe("PROHIBITED");
  expect(medicationStatus(data, [rule("APPROVAL_REQUIRED")])).toBe("UNKNOWN");
  expect(medicationStatus(data, [rule("NO_RESTRICTION_FOUND")])).toBe(
    "UNKNOWN"
  );
  // 분류할 수 있는 품목이면 승인 필요와 제한 없음이 그대로 나온다.
  const [{ data: classified }] = selectionOf(batch, "202200407");
  expect(medicationStatus(classified, [rule("APPROVAL_REQUIRED")])).toBe(
    "APPROVAL_REQUIRED"
  );
  expect(medicationStatus(classified, [rule("NO_RESTRICTION_FOUND")])).toBe(
    "NO_RESTRICTION_FOUND"
  );
});

test("분류 불가 성분이 판단 보류의 이유 문구에 드러난다", async () => {
  const { batch } = await japan();
  const result = assessSelection(
    selectionOf(batch, "202200407", (ingredients) => {
      ingredients[0] = {
        ...ingredients[0],
        whoInn: "",
        ingredientId: "unmapped-inn",
      };
    })
  );
  expect(result.medications[0].reason).toContain("unmapped-inn");
});

test("목록의 분류 코드와 향정 종별은 일본 규제 목록 DB의 코드를 쓴다", async () => {
  const { policy } = await japan();
  const list = policy.classifications.JP;
  expect(list.metamfetamine.code).toBe("S");
  expect(list.methaqualone).toMatchObject({ code: "P", schedule: "P1" });
  expect(list.modafinil).toMatchObject({ code: "P", schedule: "P1" });
  expect(list.pentazocine).toMatchObject({ code: "P", schedule: "P2" });
  expect(list.zolpidem).toMatchObject({ code: "P", schedule: "P3" });
  expect(list.pseudoephedrine.code).toBe("SRM");
});

test("INN이 있는데 목록에 없는 성분은 분류 단계가 판정을 바꾸지 않는다", async () => {
  const { batch } = await japan();
  const baseline = assessSelection(selectionOf(batch, "202200407"));
  const result = assessSelection(
    selectionOf(batch, "202200407", (ingredients) => {
      ingredients.push({
        ...ingredients[0],
        whoInn: "loxoprofen",
        ingredientId: "loxoprofen",
      });
    })
  );
  expect(result.medications[0].status).toBe(baseline.medications[0].status);
  const [{ data }] = selectionOf(batch, "202200407", (ingredients) => {
    ingredients.push({
      ...ingredients[0],
      whoInn: "loxoprofen",
      ingredientId: "loxoprofen",
    });
  });
  expect(
    classifyIngredients(data).find((c) => c.whoInn === "loxoprofen")
  ).toMatchObject({ code: "NOT_IN_LIST" });
});

test("성분 연결표에서 해석이 필요 없는 성분은 모두 연결된 물질의 분류 코드로 분류되어 있다", async () => {
  const { policy } = await japan();
  const list = policy.classifications.JP;
  const links = JSON.parse(
    await readFile(join(policyRoot, "ingredient-links/JP.json"), "utf8")
  ) as {
    substances: Record<string, { categories: string[] }>;
    ingredients: Record<
      string,
      {
        baseNameEn: string;
        links: { substanceId: number; interpretation: boolean }[];
      }
    >;
  };
  const checked: string[] = [];
  for (const [
    materialCode,
    { baseNameEn, links: ingredientLinks },
  ] of Object.entries(links.ingredients)) {
    const direct = ingredientLinks.filter(
      ({ interpretation }) => !interpretation
    );
    if (!baseNameEn || !direct.length) continue;
    const categories = direct.flatMap(
      ({ substanceId }) => links.substances[String(substanceId)]!.categories
    );
    expect(list[baseNameEn], `${materialCode} ${baseNameEn}`).toBeDefined();
    expect(categories, `${materialCode} ${baseNameEn}`).toContain(
      list[baseNameEn]!.code
    );
    checked.push(baseNameEn);
  }
  expect(checked.length).toBeGreaterThan(50);
});

test("WHO INN이 null인 성분은 분류할 수 없는 성분으로 처리한다", () => {
  const result = classifyIngredients({
    ingredients: [
      {
        ingredientId: "x",
        // 기존 데이터에서 전달될 수 있는 런타임 값을 재현한다.
        whoInn: null as unknown as string,
        amount: null,
        amountUnit: null,
        basisQuantity: "1",
        basisUnit: "tablet",
      },
    ],
    ingredientClassificationList: {},
  });
  expect(result).toEqual([
    {
      ingredientId: "x",
      whoInn: "",
      code: "UNCLASSIFIABLE",
      schedule: null,
      basis: [],
    },
  ]);
});
