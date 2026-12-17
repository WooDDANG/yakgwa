import { z } from "zod";
import {
  dosageFormClasses,
  externalDosageFormClasses,
  unitTotalMethods,
  type CatalogItem,
  type MfdsIngredientRow,
} from "../entity/catalog.js";

/** 식약처 정규화 CSV 4종의 파일 이름. `mfdsCatalogFiles` 순서가 `MfdsCatalogTexts` 필드 순서다. */
export const mfdsCatalogFiles = [
  "mfds_products.csv",
  "mfds_ingredients.csv",
  "mfds_product_ingredients.csv",
  "mfds_dosage.csv",
] as const;

/** 정규화 CSV 4종의 내용과 선택적 낱알 식별 이미지 CSV */
export interface MfdsCatalogTexts {
  products: string;
  ingredients: string;
  productIngredients: string;
  dosage: string;
  pillIdentification?: string;
}

/**
 * `pill_identification.csv`에서 `item_seq`별 낱알 이미지 URL(`image_url`) 맵을 만든다.
 * URL이 비어 있거나 http(s) 형식이 아닌 행은 건너뛴다.
 */
export function parsePillImages(csvText: string): Map<string, string> {
  const images = new Map<string, string>();
  for (const row of parseCsv(csvText)) {
    const itemSeq = row.item_seq?.trim();
    const url = row.image_url?.trim();
    if (!itemSeq || !url || !/^https?:\/\//.test(url)) continue;
    if (!images.has(itemSeq)) images.set(itemSeq, url);
  }
  return images;
}

/** 첫 줄을 열 이름으로 읽는 CSV 파서(RFC 4180: 따옴표 안의 쉼표·줄바꿈·이중 따옴표). 열 개수가 다른 행은 실패한다. */
export function parseCsv(input: string): Record<string, string>[] {
  const text = input.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    cell = "";
    if (row.length > 1 || row[0] !== "") records.push(row);
    row = [];
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") endRow();
    else if (char !== "\r") cell += char;
  }
  if (cell !== "" || row.length) endRow();
  const [header, ...rows] = records;
  if (!header) throw new Error("CSV에 열 이름 줄이 없습니다.");
  return rows.map((cells, index) => {
    if (cells.length !== header.length) {
      throw new Error(
        `${index + 2}행: 열 ${cells.length}개 (열 이름은 ${header.length}개)`
      );
    }
    return Object.fromEntries(header.map((name, i) => [name, cells[i]]));
  });
}

const text = z.string();
const optionalText = (max: number) =>
  text.max(max).transform((value) => value || null);
/** 십진수 문자열. 부동소수점 찌꺼기(0.16666999999999998)는 소수 8자리로 반올림한다. */
const decimal = text.pipe(
  z
    .string()
    .regex(/^\d{1,12}(\.\d+)?$/)
    .or(z.literal(""))
    .transform((value) =>
      !value || !/\.\d{9,}$/.test(value)
        ? value || null
        : Number(value).toFixed(8).replace(/0+$/, "").replace(/\.$/, "")
    )
);
/** YYYYMMDD → 그날 0시(UTC). 비어 있으면 null */
const day = text.pipe(
  z
    .string()
    .regex(/^\d{8}$/)
    .refine((value) => {
      const date = new Date(
        `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}T00:00:00Z`
      );
      return (
        !Number.isNaN(date.getTime()) &&
        date
          .toISOString()
          .startsWith(
            `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`
          )
      );
    }, "존재하지 않는 날짜")
    .or(z.literal(""))
    .transform((value) =>
      value
        ? new Date(
            `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}T00:00:00Z`
          )
        : null
    )
);

const productRow = z.object({
  item_seq: z.string().regex(/^\d{9}$/),
  item_name: z.string().min(1),
  entp_name: optionalText(191),
  etc_otc: z.enum(["전문의약품", "일반의약품"]),
  narcotic_kind_kr: optionalText(191),
  status: z.string().min(1),
  cancel_date: day,
  permit_date: day,
  unit_total_text: optionalText(65535),
  unit_kind: optionalText(16),
  unit_total_amount: decimal,
  unit_total_unit: optionalText(16),
  unit_total_method: z.enum(unitTotalMethods),
  dosage_form_class: z.enum(dosageFormClasses),
  external_24_candidate: z.enum(["0", "1"]),
  dosage_form_method: optionalText(64),
});

const ingredientRow = z.object({
  m_code: z.string().min(1).max(32),
  name_en: optionalText(512),
  name_en_method: z.string().min(1).max(32),
  base_name_en: optionalText(512),
  salt_suffix_en: optionalText(64),
});

const productIngredientRow = z.object({
  item_seq: z.string().regex(/^\d{9}$/),
  m_code: z.string().min(1).max(32),
  tamt_seq: z.string().min(1).max(16),
  amount: optionalText(64),
  unit_kr: optionalText(32),
  ingredient_name_kr: z.string().min(1).max(512),
});

const dosageRow = z.object({
  item_seq: z.string().regex(/^\d{9}$/),
  max_daily_amount: decimal,
  max_daily_unit: optionalText(16),
  max_daily_units: decimal,
  unit_strength_mg: decimal,
  parse_method: z.string().min(1).max(64),
});

/** 식약처 단위 이름 → 표준 단위. 표준에 없는 단위는 원문 그대로 둔다. */
const standardUnits: Record<string, string> = {
  밀리그램: "mg",
  그램: "g",
  마이크로그램: "ug",
  밀리리터: "mL",
  킬로그램: "kg",
  마이크로리터: "uL",
};

const plainNumber = /^\d+(\.\d+)?$/;

function readRows<S extends z.ZodType>(
  file: string,
  content: string,
  schema: S
): z.output<S>[] {
  return parseCsv(content).map((row, index) => {
    const parsed = schema.safeParse(row);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(
        `${file} ${index + 2}행: ${issue.path.join(".")} ${issue.message}`
      );
    }
    return parsed.data;
  });
}

/**
 * 식약처 정규화 CSV 4종(품목·성분·품목×성분·용법)을 카탈로그 품목으로 합친다. 용법용량 원문(`ud_text`)은
 * 읽지 않는다. 외용제 후보 열이 제형 분류와 어긋나거나 품목에 없는 용법 행이 있으면 실패한다.
 */
export function buildMfdsCatalog(
  texts: MfdsCatalogTexts,
  /** 품목 목록에 없는 품목의 성분 행(원본에 있는 고아 행)은 버린다. 버릴 때마다 알린다. */
  onOrphanIngredientRows?: (itemCode: string, rowCount: number) => void
): Map<string, CatalogItem> {
  const ingredients = new Map(
    readRows("mfds_ingredients.csv", texts.ingredients, ingredientRow).map(
      (row) => [row.m_code, row]
    )
  );
  const dosage = new Map<string, z.output<typeof dosageRow>>();
  for (const row of readRows("mfds_dosage.csv", texts.dosage, dosageRow)) {
    if (dosage.has(row.item_seq)) {
      throw new Error(`mfds_dosage.csv: 품목 ${row.item_seq} 중복`);
    }
    dosage.set(row.item_seq, row);
  }

  const ingredientRows = new Map<string, MfdsIngredientRow[]>();
  for (const row of readRows(
    "mfds_product_ingredients.csv",
    texts.productIngredients,
    productIngredientRow
  )) {
    const ingredient = ingredients.get(row.m_code);
    if (!ingredient) {
      throw new Error(
        `mfds_product_ingredients.csv: 성분 ${row.m_code}이 성분 목록에 없음`
      );
    }
    const parsed: MfdsIngredientRow = {
      materialCode: row.m_code,
      totalAmountSequence: row.tamt_seq,
      nameKr: row.ingredient_name_kr,
      amountText: row.amount,
      amountValue:
        row.amount && plainNumber.test(row.amount) ? row.amount : null,
      unitKr: row.unit_kr,
      unit: row.unit_kr ? (standardUnits[row.unit_kr] ?? row.unit_kr) : null,
      nameEn: ingredient.name_en,
      baseNameEn: ingredient.base_name_en,
      saltSuffixEn: ingredient.salt_suffix_en,
      nameEnMethod: ingredient.name_en_method,
    };
    const rows = ingredientRows.get(row.item_seq);
    if (
      rows?.some(
        (other) =>
          other.materialCode === parsed.materialCode &&
          other.totalAmountSequence === parsed.totalAmountSequence
      )
    ) {
      throw new Error(
        `mfds_product_ingredients.csv: 품목 ${row.item_seq}의 성분 ${row.m_code}(순번 ${row.tamt_seq}) 중복`
      );
    }
    if (rows) rows.push(parsed);
    else ingredientRows.set(row.item_seq, [parsed]);
  }

  const pillImages = texts.pillIdentification
    ? parsePillImages(texts.pillIdentification)
    : undefined;
  const items = new Map<string, CatalogItem>();
  for (const row of readRows("mfds_products.csv", texts.products, productRow)) {
    if (items.has(row.item_seq)) {
      throw new Error(`mfds_products.csv: 품목 ${row.item_seq} 중복`);
    }
    const external = (externalDosageFormClasses as readonly string[]).includes(
      row.dosage_form_class
    );
    if ((row.external_24_candidate === "1") !== external) {
      throw new Error(
        `품목 ${row.item_seq}: external_24_candidate(${row.external_24_candidate})가 제형 분류 ${row.dosage_form_class}와 어긋납니다.`
      );
    }
    const maxDaily = dosage.get(row.item_seq);
    if (!maxDaily) {
      throw new Error(`mfds_dosage.csv: 품목 ${row.item_seq}의 용법 행 없음`);
    }
    items.set(row.item_seq, {
      itemCode: row.item_seq,
      productName: row.item_name,
      manufacturer: row.entp_name,
      permitStatus: row.status,
      prescriptionClassRaw: row.etc_otc,
      ingredientText: null,
      imageUrl: pillImages?.get(row.item_seq) ?? null,
      mfds: {
        medicationClass: row.etc_otc === "전문의약품" ? "PRESCRIPTION" : "OTC",
        narcoticKind: row.narcotic_kind_kr,
        permitDate: row.permit_date,
        cancelDate: row.cancel_date,
        unitTotalText: row.unit_total_text,
        unitKind: row.unit_kind,
        unitTotalAmount: row.unit_total_amount,
        unitTotalUnit: row.unit_total_unit,
        unitTotalMethod: row.unit_total_method,
        dosageFormClass: row.dosage_form_class,
        dosageFormMethod: row.dosage_form_method,
        external24Candidate: external,
        maxDailyAmount: maxDaily.max_daily_amount,
        maxDailyUnit: maxDaily.max_daily_unit,
        maxDailyUnits: maxDaily.max_daily_units,
        unitStrengthMg: maxDaily.unit_strength_mg,
        maxDailyMethod: maxDaily.parse_method,
      },
      mfdsIngredients: [],
    });
  }
  for (const itemCode of dosage.keys()) {
    if (!items.has(itemCode)) {
      throw new Error(`mfds_dosage.csv: 품목 ${itemCode}이 품목 목록에 없음`);
    }
  }

  for (const [itemCode, rows] of ingredientRows) {
    const item = items.get(itemCode);
    if (item) item.mfdsIngredients = rows;
    else onOrphanIngredientRows?.(itemCode, rows.length);
  }
  return items;
}
