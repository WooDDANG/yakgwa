import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import request from "supertest";
import { afterAll, beforeAll, expect, test } from "vitest";
import { searchResult } from "../src/dto/medication-search.dto.js";
import { approvalPendingLabel } from "../src/entity/decision-status.js";
import {
  buildMfdsCatalog,
  mfdsCatalogFiles,
} from "../src/loaders/mfds-catalog.js";
import { importCatalog } from "../src/repositories/catalog.js";
import { withTestPrisma } from "./support/mysql.js";
import {
  loadRepositoryPolicy,
  testDatabaseUrl,
} from "./support/policy-mysql.js";

/**
 * 현재 정책에 검토한 품목 데이터가 없는 식약처 카탈로그 품목의 검색과 판정. 저장소 정책 원본과 식약처 카탈로그
 * 표본(`fixtures/mfds-catalog`)을 MySQL에 적재하고, 화면처럼 검색 결과가 알려 준 단위로 반입 수량을 보낸다.
 * 검토 품목 데이터는 적재하지 않아 타이레놀정500밀리그람도 카탈로그 품목으로 판정된다.
 */
const fixture = new URL("./fixtures/mfds-catalog/", import.meta.url);

let policy: Awaited<ReturnType<typeof loadRepositoryPolicy>>;

beforeAll(async () => {
  if (!testDatabaseUrl) return;
  policy = await loadRepositoryPolicy(testDatabaseUrl, { medications: {} });
  const [products, ingredients, productIngredients, dosage] = await Promise.all(
    mfdsCatalogFiles.map((name) => readFile(new URL(name, fixture), "utf8"))
  );
  await withTestPrisma((prisma) =>
    importCatalog(prisma, {
      items: buildMfdsCatalog({
        products,
        ingredients,
        productIngredients,
        dosage,
      }),
      sourceSha256: randomBytes(32).toString("hex"),
      sourceLocation: "tests/fixtures/mfds-catalog",
      provider: "식품의약품안전처",
      importedAt: new Date(),
    })
  );
}, 120_000);

afterAll(async () => {
  await policy?.close();
});

/** 이름으로 검색해 그 품목을 고른다. 수량 단위는 화면처럼 첫 성분 함량의 기준 단위다. */
async function pick(productName: string) {
  const response = await request(policy.app)
    .get("/api/medications")
    .query({ q: productName })
    .expect(200);
  const found = searchResult
    .parse(response.body)
    .medications.find((item) => item.productName === productName);
  if (!found) throw new Error(`${productName}을 찾지 못함`);
  return { ...found, unit: found.strengths[0]?.basisUnit };
}

async function assess(productName: string, quantity?: number) {
  const { medicationId, unit } = await pick(productName);
  const result = await policy.assess({
    destination: "JP",
    medications: [
      quantity === undefined
        ? { medicationId }
        : { medicationId, quantity, unit },
    ],
  });
  const [medication] = result.medications;
  return {
    medication,
    statusOf: (ruleId: string) =>
      medication.rules.find(({ id }) => id === ruleId)?.status,
  };
}

const tylenol = "타이레놀정500밀리그람(아세트아미노펜)";
const topical = "제로무원스외용액(테르비나핀염산염)";

test.skipIf(!testDatabaseUrl)(
  "카탈로그 품목의 검색 결과는 성분 함량과 수량 단위를 싣는다",
  async () => {
    expect((await pick(tylenol)).strengths).toEqual([
      {
        whoInn: "paracetamol",
        amount: "500",
        amountUnit: "mg",
        basisQuantity: "1",
        basisUnit: "tablet",
      },
    ]);
    // 액제는 단위 총량(100 mL)당 함량이고 수량도 mL로 센다.
    const syrup = await pick("코대원포르테시럽");
    expect(syrup.strengths.map(({ whoInn }) => whoInn)).toEqual([
      "ammonium chloride",
      "chlorphenamine",
      "dihydrocodeine",
      "methylephedrine",
    ]);
    for (const strength of syrup.strengths)
      expect(strength).toMatchObject({
        basisQuantity: "100",
        basisUnit: "mL",
      });
    // 외용제는 개수로 세고, 함량 기준이 개수가 아니라 이름만 싣는다.
    expect((await pick(topical)).strengths).toEqual([
      {
        whoInn: "terbinafine",
        amount: null,
        amountUnit: null,
        basisQuantity: "1",
        basisUnit: "개",
      },
    ]);
  }
);

test.skipIf(!testDatabaseUrl)(
  "일본 목록에 걸리는 성분이 없는 일반의약품도 허가 1일 최대 복용량으로 30일분 기준을 판정한다",
  async () => {
    // 허가 1일 최대 8정: 240정은 30일분, 248정은 31일분이다.
    const within = await assess(tylenol, 240);
    expect(within.medication).toMatchObject({
      status: "NO_RESTRICTION_FOUND",
      requiredProcedures: [],
    });
    expect(within.medication.rules.map(({ id }) => id)).toEqual([
      "jp-days-supply-unreviewed",
    ]);
    expect(within.medication.rules[0].evidence.length).toBeGreaterThan(0);

    const exceeded = await assess(tylenol, 248);
    expect(exceeded.medication).toMatchObject({
      status: "APPROVAL_REQUIRED",
      requiredProcedures: [{ type: "IMPORT_CONFIRMATION" }],
    });
    expect(exceeded.medication.rules[0].reason).toContain("31일분");
  }
);

test.skipIf(!testDatabaseUrl)(
  "반입 수량이 없으면 카탈로그 품목도 며칠분 기준을 넘는 것으로 보고 승인 필요다",
  async () => {
    const { medication } = await assess(tylenol);
    expect(medication).toMatchObject({
      status: "APPROVAL_REQUIRED",
      requiredProcedures: [{ type: "IMPORT_CONFIRMATION" }],
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "일반의약품 외용제는 개수 상한 기준을 개수로 판정하고, 일본 지정 여부를 몰라 대표 판정은 판단 보류다",
  async () => {
    const within = await assess(topical, 24);
    expect(within.statusOf("jp-external-count-24")).toBe(
      "NO_RESTRICTION_FOUND"
    );
    expect(within.statusOf("jp-days-supply-unreviewed")).toBe("UNKNOWN");
    expect(within.medication.status).toBe("UNKNOWN");

    const exceeded = await assess(topical, 25);
    expect(exceeded.statusOf("jp-external-count-24")).toBe("APPROVAL_REQUIRED");
    expect(exceeded.medication).toMatchObject({
      status: "UNKNOWN",
      displayLabel: approvalPendingLabel,
      requiredProcedures: [{ type: "IMPORT_CONFIRMATION" }],
    });
  }
);
