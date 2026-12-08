import { z } from "zod";
import { evidenceGrades, evidenceQuoteFields } from "./evidence-quote.js";
import {
  jpDesignForeignKeys,
  jpDesignPrimaryKeys,
  jpDesignProblems,
  jpDesignRows,
} from "./jp-design.js";

/**
 * 일본 참조 데이터(#458)의 정책 원본 형식. `data/policies/jp-reference/<테이블 이름>.json`이 테이블 하나이고
 * `{ "rows": [...] }`다. 열 이름과 키(`substance_id`, `basis_id`, `list_id` 등)는 yakgwa_docs의 규칙 DB
 * (`jp_rules.sqlite`)와 같다. 후속 티켓(성분 연결표 #456 등)이 같은 ID로 잇는다.
 */

const str = z.string();
const text = z.string().nullable();
const int = z.number().int();
const intOrNull = int.nullable();

/** 참조 데이터 15개 테이블의 행 형식(알 수 없는 열이 있으면 실패한다). */
const jpListRows = {
  sources: z.strictObject({
    source_id: str.min(1),
    publisher: text,
    lang: text,
    kind: text,
    url: text,
  }),
  source_files: z.strictObject({
    path: str.min(1),
    source_id: str,
    sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
    bytes: intOrNull,
    fetched_at: text,
  }),
  legal_basis: z.strictObject({
    basis_id: str.min(1),
    origin: z.enum(["extraction", "curation"]),
    domain: text,
    source_id: str,
    file: str.min(1),
    line_start: intOrNull,
    line_end: intOrNull,
    locator: text,
    authority: text,
    authority_rank: intOrNull,
    quote: str,
    translation_ko: text,
    quote_verified: int,
    quote_found_line: intOrNull,
    verify_note: text,
  }),
  control_categories: z.strictObject({
    category_code: str.min(1),
    name_ja: text,
  }),
  psychotropic_schedules: z.strictObject({
    schedule_code: str.min(1),
    name_short_ja: text,
    name_full_ja: text,
    roman: text,
  }),
  designated_medical_use_codes: z.strictObject({
    use_code: str.min(1),
    text_ja: text,
    source_row: text,
  }),
  lists: z.strictObject({
    list_id: str.min(1),
    kind: z.enum(["substance", "no_quantity", "carry_limit"]),
    title_ja: text,
    law_basis: text,
    source_id: text,
    traveller_exception: intOrNull,
    traveller_exception_text: text,
    registry_spec_json: z.record(z.string(), z.unknown()).nullable(),
  }),
  substances: z.strictObject({
    substance_id: int,
    list_id: str,
    number: text,
    schedule_code: text,
    prohibited: intOrNull,
    designated_date: text,
    note: text,
    source_id: str,
    source_path: text,
    source_row: text,
  }),
  substance_names: z.strictObject({
    substance_id: int,
    lang: str.min(1),
    name_type: z.enum(["name", "alias"]),
    name: str.min(1),
    name_key: str.min(1),
  }),
  substance_categories: z.strictObject({
    substance_id: int,
    category_code: str,
  }),
  substance_medical_uses: z.strictObject({
    substance_id: int,
    use_code: str,
    partial: int,
  }),
  list_clauses: z.strictObject({
    clause_id: int,
    list_id: str,
    number: text,
    text_ja: text,
    note: text,
    source_id: text,
    source_path: text,
    source_row: text,
  }),
  psychotropic_carry_limits_law: z.strictObject({
    limit_id: int,
    schedule_code: str,
    name_ja: text,
    alias_ja: text,
    amount: z.number().nullable(),
    unit: text,
    amount_text: text,
    substance_id: intOrNull,
    source_id: str,
    source_path: text,
    normalized_file: text,
    normalized_line: intOrNull,
  }),
  psychotropic_carry_limits_ncd: z.strictObject({
    limit_id: int,
    schedule_code: str,
    name_en: text,
    amount: z.number().nullable(),
    unit: text,
    source_id: str,
    source_path: text,
  }),
  no_quantity_items: z.strictObject({
    item_id: int,
    list_id: str,
    number: str,
    name_ja: text,
    name_en: text,
    maker: text,
    appearance: text,
    parse_note: text,
    source_id: str,
    source_path: text,
  }),
} as const;

/**
 * 테이블마다 행 형식. 참조 데이터 15개(#458)와 판정 설계·검수 기록 23개(#460, `jp-design.ts`)이고
 * 같은 묶음으로 적재한다.
 */
export const jpReferenceRows = { ...jpListRows, ...jpDesignRows } as const;

export type JpReferenceTable = keyof typeof jpReferenceRows;
export const jpReferenceTables = Object.keys(
  jpReferenceRows
) as JpReferenceTable[];

export type JpReferenceRow<T extends JpReferenceTable> = z.infer<
  (typeof jpReferenceRows)[T]
>;
export type JpReference = { [T in JpReferenceTable]: JpReferenceRow<T>[] };

/** 파일 하나(`jp-reference/<테이블>.json`)의 형식 */
export const jpReferenceFile = (table: JpReferenceTable) =>
  z.strictObject({ rows: z.array(jpReferenceRows[table]) });

/** 테이블의 기본 키 열 */
export const jpPrimaryKeys: { [T in JpReferenceTable]: string[] } = {
  ...jpDesignPrimaryKeys,
  sources: ["source_id"],
  source_files: ["path"],
  legal_basis: ["basis_id"],
  control_categories: ["category_code"],
  psychotropic_schedules: ["schedule_code"],
  designated_medical_use_codes: ["use_code"],
  lists: ["list_id"],
  substances: ["substance_id"],
  substance_names: ["substance_id", "lang", "name_type"],
  substance_categories: ["substance_id", "category_code"],
  substance_medical_uses: ["substance_id", "use_code"],
  list_clauses: ["clause_id"],
  psychotropic_carry_limits_law: ["limit_id"],
  psychotropic_carry_limits_ncd: ["limit_id"],
  no_quantity_items: ["item_id"],
};

/** 외래 키: [자식 테이블, 자식 열, 부모 테이블, 부모 열]. 자식 열 중 하나라도 null이면 검사하지 않는다. */
export const jpForeignKeys: [
  JpReferenceTable,
  string[],
  JpReferenceTable,
  string[],
][] = [
  ...(jpDesignForeignKeys as [
    JpReferenceTable,
    string[],
    JpReferenceTable,
    string[],
  ][]),
  ["source_files", ["source_id"], "sources", ["source_id"]],
  ["legal_basis", ["source_id"], "sources", ["source_id"]],
  ["lists", ["source_id"], "sources", ["source_id"]],
  ["substances", ["list_id"], "lists", ["list_id"]],
  [
    "substances",
    ["schedule_code"],
    "psychotropic_schedules",
    ["schedule_code"],
  ],
  ["substances", ["source_id"], "sources", ["source_id"]],
  ["substance_names", ["substance_id"], "substances", ["substance_id"]],
  ["substance_categories", ["substance_id"], "substances", ["substance_id"]],
  [
    "substance_categories",
    ["category_code"],
    "control_categories",
    ["category_code"],
  ],
  ["substance_medical_uses", ["substance_id"], "substances", ["substance_id"]],
  [
    "substance_medical_uses",
    ["use_code"],
    "designated_medical_use_codes",
    ["use_code"],
  ],
  ["list_clauses", ["list_id"], "lists", ["list_id"]],
  ["list_clauses", ["source_id"], "sources", ["source_id"]],
  [
    "psychotropic_carry_limits_law",
    ["schedule_code"],
    "psychotropic_schedules",
    ["schedule_code"],
  ],
  [
    "psychotropic_carry_limits_law",
    ["substance_id"],
    "substances",
    ["substance_id"],
  ],
  ["psychotropic_carry_limits_law", ["source_id"], "sources", ["source_id"]],
  ["psychotropic_carry_limits_law", ["source_path"], "source_files", ["path"]],
  [
    "psychotropic_carry_limits_ncd",
    ["schedule_code"],
    "psychotropic_schedules",
    ["schedule_code"],
  ],
  ["psychotropic_carry_limits_ncd", ["source_id"], "sources", ["source_id"]],
  ["psychotropic_carry_limits_ncd", ["source_path"], "source_files", ["path"]],
  ["no_quantity_items", ["list_id"], "lists", ["list_id"]],
  ["no_quantity_items", ["source_id"], "sources", ["source_id"]],
  ["no_quantity_items", ["source_path"], "source_files", ["path"]],
];

/** 근거 등급 → 순위(DB `authority_rank`). 법률 > 정령 > 성령 > 告示·통지 > 안내문 > FAQ > 영문 안내 > 참고. */
const gradeRank: Record<(typeof evidenceGrades)[number], number> = {
  law: 1,
  cabinet_order: 2,
  ministerial_ordinance: 3,
  notice: 4,
  official_list: 4,
  guidance: 5,
  official_guidance: 5,
  official_faq: 6,
  official_guidance_en: 7,
  reference: 8,
};

const quoteEvidence = z.strictObject({
  ...evidenceQuoteFields,
  quote: evidenceQuoteFields.quote.unwrap(),
});

/**
 * 근거 한 행이 인용 검증(#450)을 통과했는지 본다. 인용문·위치·등급·번역·검증 결과의 형식은 규정 근거의
 * 인용 필드와 같은 규칙으로 검사하고, 거기에 원문 대조를 마친 근거(`quote_verified = 1`, 찾은 줄 있음)이고
 * 등급과 순위가 맞는 것만 받는다. 문제를 문장으로 돌려주고 통과하면 빈 목록이다.
 */
export function legalBasisProblems(row: JpReferenceRow<"legal_basis">) {
  const problems: string[] = [];
  const parsed = quoteEvidence.safeParse({
    quote: row.quote,
    quoteLocation: {
      locator: row.locator?.trim() || undefined,
      file: row.file,
      lineStart: row.line_start ?? undefined,
      lineEnd: row.line_end ?? undefined,
    },
    grade: row.authority ?? undefined,
    translation: row.translation_ko?.trim() || undefined,
    quoteVerification: {
      verified: row.quote_verified === 1,
      foundLine: row.quote_found_line ?? undefined,
      note: row.verify_note?.trim() || undefined,
    },
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      problems.push(`${issue.path.join(".")} ${issue.message}`);
    }
  }
  if (row.quote_verified !== 1) problems.push("인용 검증을 통과하지 못함");
  if (row.quote_found_line === null)
    problems.push("원문에서 인용문을 찾은 줄이 없음");
  if (row.authority === null) problems.push("근거 등급이 없음");
  else if (
    gradeRank[row.authority as keyof typeof gradeRank] !== row.authority_rank
  )
    problems.push("근거 등급과 순위가 맞지 않음");
  return problems;
}

/**
 * 테이블 전체를 교차 검사한다: 기본 키 중복, 외래 키 끊김, 근거 인용 검증. 문제는 모아서 돌려준다.
 */
export function jpReferenceProblems(reference: JpReference) {
  const problems: string[] = [];
  const keyOf = (row: Record<string, unknown>, columns: string[]) =>
    JSON.stringify(columns.map((column) => row[column]));
  const keys = new Map<JpReferenceTable, Set<string>>();
  for (const table of jpReferenceTables) {
    const seen = new Set<string>();
    for (const row of reference[table] as Record<string, unknown>[]) {
      const key = keyOf(row, jpPrimaryKeys[table]);
      if (seen.has(key)) problems.push(`${table}: 기본 키 ${key} 중복`);
      seen.add(key);
    }
    keys.set(table, seen);
  }
  for (const [child, columns, parent, parentColumns] of jpForeignKeys) {
    // 부모 열은 기본 키이거나 기본 키의 첫 열이다(substance_id). 기본 키 전체가 아니면 행을 훑어 찾는다.
    const parentKeys =
      parentColumns.length === jpPrimaryKeys[parent].length &&
      parentColumns.every((c, i) => c === jpPrimaryKeys[parent][i])
        ? keys.get(parent)!
        : new Set(
            (reference[parent] as Record<string, unknown>[]).map((row) =>
              keyOf(row, parentColumns)
            )
          );
    for (const row of reference[child] as Record<string, unknown>[]) {
      if (columns.some((column) => row[column] === null)) continue;
      if (!parentKeys.has(keyOf(row, columns))) {
        problems.push(
          `${child}.${columns.join(",")}=${keyOf(row, columns)}가 ${parent}에 없음`
        );
      }
    }
  }
  for (const row of reference.legal_basis) {
    for (const problem of legalBasisProblems(row)) {
      problems.push(`legal_basis ${row.basis_id}: ${problem}`);
    }
  }
  problems.push(...jpDesignProblems(reference));
  return problems;
}
