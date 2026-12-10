import type { z } from "zod";
import type { PolicySourceSet } from "../../entity/policy-source.js";
import {
  jpReferenceProblems,
  jpReferenceTables,
  type JpReference,
  type JpReferenceTable,
} from "../../entity/jp-reference.js";

export class PolicyFileErrors {
  readonly messages: string[] = [];
  add(path: string, message: string) {
    this.messages.push(`${path}: ${message}`);
  }
  parse<T>(path: string, schema: z.ZodType<T>, contents: string) {
    let value: unknown;
    try {
      value = JSON.parse(contents);
    } catch (error) {
      this.add(path, `JSON 해석 실패 (${String(error)})`);
      return null;
    }
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues) {
      this.add(path, `${issue.path.join(".") || "(최상위)"} ${issue.message}`);
    }
    return null;
  }
  throwIfAny() {
    if (this.messages.length) {
      throw new Error(`정책 원본 검증 실패\n${this.messages.join("\n")}`);
    }
  }
}

/** 원문 인용문을 비교할 때 쓰는 정규화: NFKC로 바꾸고 모든 공백을 지운다. */
export function normalizeQuote(text: string) {
  return text.normalize("NFKC").replace(/\s+/gu, "");
}

/**
 * 일본 참조 데이터를 검증한다(#458). 파일이 하나도 없으면 `null`(적재하지 않음)이고, 하나라도 있으면
 * 15개 테이블이 모두 있어야 한다. 기본 키·외래 키·근거 인용 검증을 통과해야 하고, 같은 정책 원본의
 * 성분 분류 목록(#452)과 성분 연결표(#456)가 이 데이터와 어긋나지 않아야 한다.
 */
export function checkJpReference(
  tables: Partial<Record<JpReferenceTable, unknown[]>>,
  classification: PolicySourceSet["classifications"][string] | undefined,
  link: PolicySourceSet["ingredientLinks"][string] | undefined,
  errors: PolicyFileErrors
): JpReference | null {
  const present = jpReferenceTables.filter((table) => tables[table]);
  if (present.length === 0) return null;
  const missing = jpReferenceTables.filter((table) => !tables[table]);
  if (missing.length) {
    errors.add(
      "jp-reference",
      `테이블 파일이 없음: ${missing.map((table) => `${table}.json`).join(", ")}`
    );
    return null;
  }
  const reference = tables as unknown as JpReference;
  for (const problem of jpReferenceProblems(reference)) {
    errors.add("jp-reference", problem);
  }
  const categories = new Set(
    reference.control_categories.map((c) => c.category_code)
  );
  const schedules = new Set(
    reference.psychotropic_schedules.map((s) => s.schedule_code)
  );
  for (const [whoInn, entry] of Object.entries(classification ?? {})) {
    if (entry.code !== "NOT_LISTED" && !categories.has(entry.code)) {
      errors.add(
        "ingredient-classifications/JP.json",
        `${whoInn}의 분류 코드 ${entry.code}가 일본 참조 데이터의 분류(control_categories)에 없음`
      );
    }
    if (entry.schedule && !schedules.has(entry.schedule)) {
      errors.add(
        "ingredient-classifications/JP.json",
        `${whoInn}의 종별 ${entry.schedule}가 일본 참조 데이터의 향정 종별에 없음`
      );
    }
  }
  const substances = new Map(
    reference.substances.map((s) => [s.substance_id, s])
  );
  const categoriesOf = new Map<number, Set<string>>();
  for (const {
    substance_id,
    category_code,
  } of reference.substance_categories) {
    categoriesOf.set(
      substance_id,
      (categoriesOf.get(substance_id) ?? new Set()).add(category_code)
    );
  }
  const linkProblem = (message: string) =>
    errors.add("ingredient-links/JP.json", message);
  for (const [id, linked] of Object.entries(link?.substances ?? {})) {
    const row = substances.get(Number(id));
    if (!row) {
      linkProblem(`물질 ${id}가 일본 참조 데이터에 없음`);
      continue;
    }
    if (row.list_id !== linked.listId)
      linkProblem(
        `물질 ${id}의 목록이 다름(${linked.listId} ≠ ${row.list_id})`
      );
    if ((row.schedule_code ?? null) !== linked.scheduleCode)
      linkProblem(`물질 ${id}의 향정 종별이 다름`);
    const expected = [...(categoriesOf.get(row.substance_id) ?? [])].sort();
    if (
      JSON.stringify(expected) !== JSON.stringify([...linked.categories].sort())
    )
      linkProblem(
        `물질 ${id}의 분류가 다름(${linked.categories} ≠ ${expected})`
      );
  }
  for (const [code, ingredient] of Object.entries(link?.ingredients ?? {})) {
    for (const { substanceId } of ingredient.links) {
      if (!substances.has(substanceId))
        linkProblem(
          `${code}가 잇는 물질 ${substanceId}가 일본 참조 데이터에 없음`
        );
    }
  }
  return reference;
}
