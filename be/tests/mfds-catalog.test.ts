import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";
import {
  dosageFormClasses,
  externalDosageFormClasses,
} from "../src/entity/catalog.js";
import { countLimitParameters } from "../src/policies/count-limit.js";
import {
  buildMfdsCatalog,
  mfdsCatalogFiles,
  parseCsv,
  type MfdsCatalogTexts,
} from "../src/loaders/mfds-catalog.js";

const fixture = new URL("./fixtures/mfds-catalog/", import.meta.url);

async function readFixture(): Promise<MfdsCatalogTexts> {
  const [products, ingredients, productIngredients, dosage] = await Promise.all(
    mfdsCatalogFiles.map((name) => readFile(new URL(name, fixture), "utf8"))
  );
  return { products, ingredients, productIngredients, dosage };
}

describe("parseCsv", () => {
  test("따옴표 안의 쉼표·줄바꿈·이중 따옴표를 한 칸으로 읽는다", () => {
    expect(parseCsv('a,b\n"x,1","줄\n바꿈 ""끝"""\n')).toEqual([
      { a: "x,1", b: '줄\n바꿈 "끝"' },
    ]);
  });

  test("UTF-8 BOM으로 시작해도 첫 열 이름을 바르게 읽는다", () => {
    expect(parseCsv("\uFEFFa,b\n1,2\n")).toEqual([{ a: "1", b: "2" }]);
  });

  test("열 개수가 다른 행은 행 번호와 함께 실패한다", () => {
    expect(() => parseCsv("a,b\n1,2\n3\n")).toThrow(/3행/);
  });
});

describe("식약처 카탈로그 변환", () => {
  test("액티피드정: 1정(220 mg), 슈도에페드린염산염 60 mg, 1일 3정과 방법을 남긴다", async () => {
    const items = buildMfdsCatalog(await readFixture());
    const item = items.get("197000053")!;
    expect(item).toMatchObject({
      productName: "액티피드정",
      permitStatus: "정상",
      prescriptionClassRaw: "일반의약품",
    });
    expect(item.mfds).toMatchObject({
      medicationClass: "OTC",
      narcoticKind: null,
      cancelDate: null,
      unitTotalText: "1정(220mg) 중",
      unitKind: "정",
      unitTotalAmount: "220.0",
      unitTotalUnit: "mg",
      unitTotalMethod: "unit_with_weight",
      dosageFormClass: "tablet",
      external24Candidate: false,
      dosageFormMethod: "name:정",
      maxDailyAmount: "3.0",
      maxDailyUnit: "정",
      maxDailyUnits: "3.0",
      maxDailyMethod: "per_dose_x_times_far|n=2",
    });
    expect(item.mfdsIngredients).toContainEqual({
      materialCode: "M203364",
      totalAmountSequence: "1",
      nameKr: "슈도에페드린염산염",
      amountText: "60",
      amountValue: "60",
      unitKr: "밀리그램",
      unit: "mg",
      nameEn: "Pseudoephedrine Hydrochloride",
      baseNameEn: "pseudoephedrine",
      saltSuffixEn: "hydrochloride",
      nameEnMethod: "single_ingredient",
    });
  });

  test("타이레놀정500: 1일 8정, 정당 500 mg이라 1일 최대 4 g이 된다", async () => {
    const { mfds } = (await buildMfdsCatalog(await readFixture())).get(
      "202106092"
    )!;
    const perDay = Number(mfds!.maxDailyUnits) * Number(mfds!.unitStrengthMg);
    expect(perDay).toBe(4000);
    expect(mfds).toMatchObject({
      unitTotalAmount: "615.04",
      unitTotalUnit: "mg",
      maxDailyUnit: "정",
    });
  });

  test("코대원포르테시럽: 100 mL 중 함량 기준과 염 형태를 남긴다", async () => {
    const item = (await buildMfdsCatalog(await readFixture())).get(
      "201309204"
    )!;
    expect(item.mfds).toMatchObject({
      medicationClass: "PRESCRIPTION",
      narcoticKind: "한외마약",
      unitTotalText: "이 약 100mL 중",
      unitTotalAmount: "100.0",
      unitTotalUnit: "mL",
      unitTotalMethod: "per_quantity",
      dosageFormClass: "oral_liquid",
      maxDailyAmount: "80.0",
      maxDailyUnit: "mL",
      maxDailyUnits: null,
    });
    const codeine = item.mfdsIngredients!.find(
      (row) => row.nameKr === "디히드로코데인타르타르산염"
    );
    expect(codeine).toMatchObject({
      amountValue: "50",
      unit: "mg",
      baseNameEn: "dihydrocodeine",
      saltSuffixEn: "tartrate",
    });
  });

  test("허가가 만료·취하된 품목도 상태와 취소일을 달고 남는다", async () => {
    const items = buildMfdsCatalog(await readFixture());
    expect(items.get("197000208")).toMatchObject({
      permitStatus: "유효기간만료",
    });
    expect(items.get("197000208")!.mfds!.cancelDate).toEqual(
      new Date("2025-07-01T00:00:00Z")
    );
    expect(items.get("197000005")).toMatchObject({ permitStatus: "취하" });
    expect(items.get("197000005")!.mfds!.cancelDate).toEqual(
      new Date("2025-04-02T00:00:00Z")
    );
  });

  test("추출하지 못한 1일 최대량은 비우고 사유 방법을 남긴다", async () => {
    const { mfds } = buildMfdsCatalog(await readFixture()).get("202203820")!;
    expect(mfds).toMatchObject({
      maxDailyAmount: null,
      maxDailyUnit: null,
      maxDailyUnits: null,
      maxDailyMethod: "no_amount_in_text",
      unitStrengthMg: "11.25",
    });
  });

  test("외용제 후보는 topical·eye·patch·nasal·ear 분류와 일치한다", async () => {
    const texts = await readFixture();
    const items = buildMfdsCatalog(texts);
    expect(items.get("202203820")!.mfds).toMatchObject({
      dosageFormClass: "topical",
      external24Candidate: true,
    });
    for (const { mfds } of items.values()) {
      expect(mfds!.external24Candidate).toBe(
        (externalDosageFormClasses as readonly string[]).includes(
          mfds!.dosageFormClass
        )
      );
    }
  });

  test("외용제 후보 열이 제형 분류와 어긋나면 적재를 거부한다", async () => {
    const texts = await readFixture();
    const header = texts.products.split("\n", 1)[0];
    const column = header.split(",").indexOf("external_24_candidate");
    const lines = texts.products.split("\n");
    const target = lines.findIndex((line) => line.startsWith("202203820,"));
    const cells = lines[target].split(",");
    cells[column] = "0";
    lines[target] = cells.join(",");
    expect(() =>
      buildMfdsCatalog({ ...texts, products: lines.join("\n") })
    ).toThrow(/202203820.*external_24_candidate/);
  });

  test("품목에 없는 용법 행은 거부한다", async () => {
    const texts = await readFixture();
    expect(() =>
      buildMfdsCatalog({
        ...texts,
        dosage: `${texts.dosage}999999999,,,,,,unparsed\n`,
      })
    ).toThrow(/999999999/);
  });

  test("품목 목록에 없는 품목의 성분 행(원본의 고아 행)은 버리고 알린다", async () => {
    const texts = await readFixture();
    const orphans: [string, number][] = [];
    const items = buildMfdsCatalog(
      {
        ...texts,
        productIngredients: `${texts.productIngredients}999999999,M203364,1,5,밀리그램,슈도에페드린염산염,\n`,
      },
      (itemCode, rowCount) => orphans.push([itemCode, rowCount])
    );
    expect(orphans).toEqual([["999999999", 1]]);
    expect(items.has("999999999")).toBe(false);
  });

  test("외용제 분류 다섯 개를 개수 상한 규칙의 dosageForms에 그대로 적을 수 있다(ADR-0014)", () => {
    expect([...externalDosageFormClasses].sort()).toEqual([
      "ear",
      "eye",
      "nasal",
      "patch",
      "topical",
    ]);
    expect(
      countLimitParameters.safeParse({
        maxCount: 24,
        dosageForms: externalDosageFormClasses,
        excludedDosageForms: ["suppository", "troche"],
        onExceed: "APPROVAL_REQUIRED",
      }).success
    ).toBe(true);
    for (const form of [
      "suppository",
      "troche",
      ...externalDosageFormClasses,
    ]) {
      expect(dosageFormClasses).toContain(form);
    }
  });

  test("같은 품목·성분·순번의 성분 행이 겹치거나 존재하지 않는 날짜면 거부한다", async () => {
    const texts = await readFixture();
    const row = texts.productIngredients.split("\n")[1];
    expect(() =>
      buildMfdsCatalog({
        ...texts,
        productIngredients: `${texts.productIngredients}${row}\n`,
      })
    ).toThrow(/중복/);
    expect(() =>
      buildMfdsCatalog({
        ...texts,
        products: texts.products.replace(",20250701,", ",20250231,"),
      })
    ).toThrow(/날짜/);
  });

  test("부동소수점 찌꺼기가 붙은 수치는 소수 8자리로 반올림한다", async () => {
    const texts = await readFixture();
    const items = buildMfdsCatalog({
      ...texts,
      dosage: texts.dosage.replace(",11.25,", ",0.16666999999999998,"),
    });
    expect(items.get("202203820")!.mfds!.unitStrengthMg).toBe("0.16667");
  });
});
