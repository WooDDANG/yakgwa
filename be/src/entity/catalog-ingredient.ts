import type { IngredientStrength } from "./assessment.js";
import { externalDosageFormClasses } from "./catalog.js";

/**
 * 식약처 카탈로그 품목의 성분 이름과 함량·수량 단위를 정하는 규칙. 판정 입력 변환(`policies/catalog-assessment.ts`)과
 * 검색 결과(`repositories/mysql.ts`)가 같은 규칙을 써서, 화면이 보낸 반입 수량의 단위가 판정이 읽는 단위와 어긋나지 않는다.
 */

/** 카탈로그 품목의 수량·함량 기준을 정하는 파생 필드 */
export interface CatalogUnitFields {
  /** 제형 분류(tablet, capsule, oral_liquid 등) */
  dosageFormClass: string | null;
  /** 제제 1단위의 총량. 방법이 per_quantity면 성분 함량의 분모 기준(예: 100 mL)이다. */
  unitTotal: { amount: string; unit: string; method: string | null } | null;
}

/** 카탈로그 성분의 영문 이름. 영문명을 정하지 못한 성분은 둘 다 null이다. */
export interface CatalogIngredientNames {
  nameEn: string | null;
  /** 염·수화물을 뺀 기본명 */
  baseNameEn: string | null;
}

/**
 * 식약처 영문 기본명이 WHO INN과 다른 성분(식약처 이름 → WHO INN). 판정 규칙의 대상 성분과 성분 분류 목록의
 * 키는 WHO INN이라, 이름이 다르면 같은 성분이 규칙에도 분류에도 걸리지 않고 검토 품목의 같은 성분과 합산되지도
 * 않는다. 검토 품목 데이터가 같은 식약처 성분을 이 INN으로 적은 이름만 담는다(타이레놀정500밀리그람의
 * 아세트아미노펜, 타이레놀콜드-에스정의 클로르페니라민).
 */
export const whoInnByCatalogName: ReadonlyMap<string, string> = new Map([
  ["acetaminophen", "paracetamol"],
  ["chlorpheniramine", "chlorphenamine"],
]);

/** 성분의 영문 이름 후보(기본명, 영문명 순). 소문자로 맞추고 WHO INN과 다른 이름은 INN으로 바꾼다. */
export function catalogIngredientNames({
  baseNameEn,
  nameEn,
}: CatalogIngredientNames) {
  return [baseNameEn, nameEn]
    .map((name) => name?.trim().toLowerCase() ?? "")
    .filter(Boolean)
    .map((name) => whoInnByCatalogName.get(name) ?? name);
}

/** 개수로 세는 품목의 수량 단위. 개수 상한 기준(`count_limit`)의 기본 개수 단위와 같아야 한다. */
export const catalogCountUnit = "개";

/** 1정·1캡슐처럼 세어서 먹는 제형 분류. 판정의 수량 단위로 그대로 쓴다. */
export const countableDosageFormClasses: ReadonlySet<string> = new Set([
  "tablet",
  "capsule",
  "pill",
]);

const externalClasses: ReadonlySet<string> = new Set(externalDosageFormClasses);

/** 부피로 재는 단위 총량의 단위. 액제는 이 단위로 수량을 센다. */
const volumeUnits: ReadonlySet<string> = new Set(["mL", "uL", "L"]);

/** 성분 함량의 기준. 액제는 단위 총량(예: 100 mL)당 함량이고, 정제·캡슐은 1단위당 함량이다. */
export function catalogStrengthBasis({
  dosageFormClass,
  unitTotal,
}: CatalogUnitFields) {
  return unitTotal?.method === "per_quantity"
    ? { quantity: unitTotal.amount, unit: unitTotal.unit }
    : { quantity: "1", unit: dosageFormClass ?? "unit" };
}

/**
 * 여행자가 이 품목의 반입 수량을 세는 단위.
 * - 정·캡슐·환은 제형 분류(`tablet` 등)다. 허가 1일 최대 복용량의 단위와 같다.
 * - 외용제는 개수 상한 기준이 읽는 개수(`개`)다.
 * - 부피당 함량인 액제·주사제는 그 부피 단위(`mL`)다.
 * - 그 밖에는 개수(`개`)다. 함량의 기준이 1개인지 확인하지 못했으므로 성분 함량의 기준 단위와 다르게 두어,
 *   판정이 성분 총량을 어림하지 않고 판단 보류하게 한다.
 */
export function catalogQuantityUnit({
  dosageFormClass,
  unitTotal,
}: CatalogUnitFields) {
  if (dosageFormClass !== null && externalClasses.has(dosageFormClass))
    return catalogCountUnit;
  if (
    dosageFormClass !== null &&
    countableDosageFormClasses.has(dosageFormClass)
  )
    return dosageFormClass;
  return unitTotal?.method === "per_quantity" && volumeUnits.has(unitTotal.unit)
    ? unitTotal.unit
    : catalogCountUnit;
}

/** 검색 결과에 보일 카탈로그 성분 한 줄. 수치는 문자열이다. */
export interface CatalogStrengthSource extends CatalogIngredientNames {
  nameKr: string;
  amount: string | null;
  unit: string | null;
}

/**
 * 검색 결과에 실을 성분 함량. 기준 단위는 여행자가 수량을 세는 단위라, 화면이 이 단위로 반입 수량을 보낸다.
 * 함량의 기준이 그 단위와 다르면(외용제는 그램당 함량인데 수량은 개수) 함량은 싣지 않고 이름만 싣는다.
 * 그래야 화면에 보이는 "1개당 함량"이 판정이 읽는 기준과 어긋나지 않는다.
 * 이름은 판정이 쓰는 영문 이름이고, 영문명을 정하지 못한 성분은 한글 원료명이다.
 */
export function catalogStrengths(
  fields: CatalogUnitFields,
  ingredients: readonly CatalogStrengthSource[]
): IngredientStrength[] {
  const basis = catalogStrengthBasis(fields);
  const unit = catalogQuantityUnit(fields);
  const perUnit = basis.unit === unit;
  return ingredients
    .map((ingredient) => {
      const amount = perUnit ? ingredient.amount : null;
      return {
        whoInn: catalogIngredientNames(ingredient)[0] ?? ingredient.nameKr,
        amount,
        amountUnit: amount === null ? null : ingredient.unit,
        basisQuantity: perUnit ? basis.quantity : "1",
        basisUnit: unit,
      };
    })
    .sort((a, b) => a.whoInn.localeCompare(b.whoInn));
}
