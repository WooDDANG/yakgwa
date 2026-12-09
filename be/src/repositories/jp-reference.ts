import { createHash } from "node:crypto";
import { Prisma } from "../generated/prisma/client.js";
import { bindingsByRule } from "../entity/jp-design.js";
import {
  jpReferenceTables,
  type JpReference,
  type JpReferenceTable,
} from "../entity/jp-reference.js";

type Transaction = Prisma.TransactionClient;

/** 한 번에 넣는 행 수. 이름 2,750행처럼 큰 테이블이 한 문장으로 너무 길어지지 않게 나눈다. */
const CHUNK = 500;

const camel = (column: string) =>
  column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

/** 정책 원본 테이블 → 쓰는 순서(부모 먼저)와 Prisma 모델 이름. */
type Writer = { createMany(args: { data: never[] }): Promise<unknown> };
const writers: Record<JpReferenceTable, (db: Transaction) => Writer> = {
  sources: (db) => db.jpSource as unknown as Writer,
  source_files: (db) => db.jpSourceFile as unknown as Writer,
  legal_basis: (db) => db.jpLegalBasis as unknown as Writer,
  control_categories: (db) => db.jpControlCategory as unknown as Writer,
  psychotropic_schedules: (db) =>
    db.jpPsychotropicSchedule as unknown as Writer,
  designated_medical_use_codes: (db) =>
    db.jpMedicalUseCode as unknown as Writer,
  lists: (db) => db.jpList as unknown as Writer,
  substances: (db) => db.jpSubstance as unknown as Writer,
  substance_names: (db) => db.jpSubstanceName as unknown as Writer,
  substance_categories: (db) => db.jpSubstanceCategory as unknown as Writer,
  substance_medical_uses: (db) => db.jpSubstanceUse as unknown as Writer,
  list_clauses: (db) => db.jpListClause as unknown as Writer,
  psychotropic_carry_limits_law: (db) =>
    db.jpCarryLimitLaw as unknown as Writer,
  psychotropic_carry_limits_ncd: (db) =>
    db.jpCarryLimitNcd as unknown as Writer,
  no_quantity_items: (db) => db.jpNoQuantityItem as unknown as Writer,
  evaluation_stages: (db) => db.jpEvaluationStage as unknown as Writer,
  verdict_vocabulary: (db) => db.jpVerdict as unknown as Writer,
  verdict_precedence: (db) => db.jpVerdictPrecedence as unknown as Writer,
  verdict_engine_mapping: (db) =>
    db.jpVerdictEngineMapping as unknown as Writer,
  canonical_logic_types: (db) => db.jpLogicType as unknown as Writer,
  decisions: (db) => db.jpDecision as unknown as Writer,
  draft_logic_types: (db) => db.jpDraftLogicType as unknown as Writer,
  draft_logic_type_basis: (db) => db.jpDraftLogicTypeBasis as unknown as Writer,
  draft_logic_type_canonical_map: (db) =>
    db.jpDraftLogicTypeMap as unknown as Writer,
  draft_rules: (db) => db.jpDraftRule as unknown as Writer,
  draft_rule_basis: (db) => db.jpDraftRuleBasis as unknown as Writer,
  draft_rule_exceptions: (db) => db.jpDraftRuleException as unknown as Writer,
  draft_decision_rules: (db) => db.jpDraftDecisionRule as unknown as Writer,
  draft_rule_parameter_overrides: (db) =>
    db.jpDraftParameterOverride as unknown as Writer,
  curated_rules: (db) => db.jpCuratedRule as unknown as Writer,
  curated_rule_decisions: (db) => db.jpCuratedRuleDecision as unknown as Writer,
  curated_rule_merges: (db) => db.jpCuratedRuleMerge as unknown as Writer,
  curated_dropped: (db) => db.jpCuratedDropped as unknown as Writer,
  curated_open_items: (db) => db.jpCuratedOpenItem as unknown as Writer,
  open_questions: (db) => db.jpOpenQuestion as unknown as Writer,
  data_requirements: (db) => db.jpDataRequirement as unknown as Writer,
  table_provenance: (db) => db.jpTableProvenance as unknown as Writer,
  substance_chembl_candidates: (db) =>
    db.jpChemblCandidate as unknown as Writer,
};

/** 정책 원본에서는 0/1이지만 MySQL에서는 불리언인 열 */
export const booleanColumns = new Set([
  "quote_verified",
  "new_in_engine",
  "is_interpretation",
  "verified",
  "basis_verified",
]);

/** 정책 원본의 행(DB 열 이름)을 Prisma 쓰기 값으로 바꾼다. */
function toData(
  referenceSetId: string,
  row: Record<string, unknown>
): Record<string, unknown> {
  const data: Record<string, unknown> = { referenceSetId };
  for (const [column, value] of Object.entries(row)) {
    data[camel(column)] = booleanColumns.has(column)
      ? value === null
        ? null
        : value === 1
      : column.endsWith("_json") && value === null
        ? Prisma.DbNull
        : value;
  }
  return data;
}

/**
 * 같은 내용이면 같은 해시가 되는 내용 해시. 행은 정책 원본에서 기본 키 순서이고 열 순서는 형식 검증을
 * 거치며 정해지므로, 테이블 순서대로 직렬화하면 된다.
 */
export const jpReferenceSha256 = (reference: JpReference) =>
  createHash("sha256")
    .update(JSON.stringify(jpReferenceTables.map((table) => reference[table])))
    .digest("hex");

/**
 * 일본 참조 데이터를 한 묶음(`JpReferenceSet`)으로 적재하고 그 ID를 돌려준다. 내용 해시가 같은 묶음이 이미
 * 있으면 새 행 없이 그 묶음을 다시 쓴다. 호출한 트랜잭션 안에서 쓰므로 정책 버전 적재가 실패하면 함께 되돌아간다.
 */
export async function loadJpReference(
  db: Transaction,
  reference: JpReference
): Promise<string> {
  const contentSha256 = jpReferenceSha256(reference);
  const existing = await db.jpReferenceSet.findUnique({
    where: { contentSha256 },
    select: { id: true },
  });
  if (existing) return existing.id;
  const { id } = await db.jpReferenceSet.create({
    data: { contentSha256 },
    select: { id: true },
  });
  for (const table of jpReferenceTables) {
    const rows = reference[table] as Record<string, unknown>[];
    const writer = writers[table](db);
    for (let start = 0; start < rows.length; start += CHUNK) {
      await writer.createMany({
        data: rows
          .slice(start, start + CHUNK)
          .map((row) => toData(id, row)) as never[],
      });
    }
  }
  return id;
}

/**
 * 묶음 안에서 해석에 기댄 결정(`is_interpretation`)에 묶인 확정 규칙을 규칙 ID 순으로 읽는다(patcher의 사람
 * 확인 분기용). 정책 원본에서 같은 값을 내는 `interpretationBoundRules`와 결과가 같다.
 */
export async function findInterpretationBoundRules(
  db: Pick<Transaction, "jpCuratedRuleDecision">,
  referenceSetId: string
) {
  const links = await db.jpCuratedRuleDecision.findMany({
    where: { referenceSetId, decision: { isInterpretation: true } },
    select: { ruleId: true, decisionId: true },
  });
  return bindingsByRule(links);
}
