import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import {
  parsePolicyFiles,
  readPolicyFilesFromDirectory,
} from "../src/loaders/policy-release/policy-files.js";
import { interpretationBoundRules } from "../src/entity/jp-design.js";
import { findInterpretationBoundRules } from "../src/repositories/jp-reference.js";
import { storePolicyRelease } from "../src/repositories/policy-release.js";
import { withTestPrisma } from "./support/mysql.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const commit = () => randomBytes(20).toString("hex");

test.skipIf(!databaseUrl)(
  "정책 JSON의 일본 참조 데이터를 MySQL에 적재하면 행 수와 외래 키가 원본과 같고, 같은 내용은 묶음을 다시 쓴다",
  async () => {
    const files = await readPolicyFilesFromDirectory(
      fileURLToPath(new URL("../../data/policies", import.meta.url))
    );
    // 검토 품목은 실제 카탈로그 적재본이 있어야 적재할 수 있어 뺀다.
    for (const path of [...files.keys()])
      if (path.startsWith("medications/")) files.delete(path);
    const policy = parsePolicyFiles(files);
    const reference = policy.jpReference!;
    await withTestPrisma(async (prisma) => {
      const first = await storePolicyRelease(prisma, {
        commitSha: commit(),
        policy,
        environment: `test-${commit().slice(0, 8)}`,
      });
      const release = await prisma.policyRelease.findUniqueOrThrow({
        where: { id: first.id },
        select: { jpReferenceSetId: true },
      });
      const where = { referenceSetId: release.jpReferenceSetId! };
      expect({
        sources: await prisma.jpSource.count({ where }),
        source_files: await prisma.jpSourceFile.count({ where }),
        legal_basis: await prisma.jpLegalBasis.count({ where }),
        control_categories: await prisma.jpControlCategory.count({ where }),
        psychotropic_schedules: await prisma.jpPsychotropicSchedule.count({
          where,
        }),
        designated_medical_use_codes: await prisma.jpMedicalUseCode.count({
          where,
        }),
        lists: await prisma.jpList.count({ where }),
        substances: await prisma.jpSubstance.count({ where }),
        substance_names: await prisma.jpSubstanceName.count({ where }),
        substance_categories: await prisma.jpSubstanceCategory.count({
          where,
        }),
        substance_medical_uses: await prisma.jpSubstanceUse.count({ where }),
        list_clauses: await prisma.jpListClause.count({ where }),
        psychotropic_carry_limits_law: await prisma.jpCarryLimitLaw.count({
          where,
        }),
        psychotropic_carry_limits_ncd: await prisma.jpCarryLimitNcd.count({
          where,
        }),
        no_quantity_items: await prisma.jpNoQuantityItem.count({ where }),
        evaluation_stages: await prisma.jpEvaluationStage.count({ where }),
        verdict_vocabulary: await prisma.jpVerdict.count({ where }),
        verdict_precedence: await prisma.jpVerdictPrecedence.count({ where }),
        verdict_engine_mapping: await prisma.jpVerdictEngineMapping.count({
          where,
        }),
        canonical_logic_types: await prisma.jpLogicType.count({ where }),
        decisions: await prisma.jpDecision.count({ where }),
        draft_logic_types: await prisma.jpDraftLogicType.count({ where }),
        draft_logic_type_basis: await prisma.jpDraftLogicTypeBasis.count({
          where,
        }),
        draft_logic_type_canonical_map: await prisma.jpDraftLogicTypeMap.count({
          where,
        }),
        draft_rules: await prisma.jpDraftRule.count({ where }),
        draft_rule_basis: await prisma.jpDraftRuleBasis.count({ where }),
        draft_rule_exceptions: await prisma.jpDraftRuleException.count({
          where,
        }),
        draft_decision_rules: await prisma.jpDraftDecisionRule.count({ where }),
        draft_rule_parameter_overrides:
          await prisma.jpDraftParameterOverride.count({ where }),
        curated_rules: await prisma.jpCuratedRule.count({ where }),
        curated_rule_decisions: await prisma.jpCuratedRuleDecision.count({
          where,
        }),
        curated_rule_merges: await prisma.jpCuratedRuleMerge.count({ where }),
        curated_dropped: await prisma.jpCuratedDropped.count({ where }),
        curated_open_items: await prisma.jpCuratedOpenItem.count({ where }),
        open_questions: await prisma.jpOpenQuestion.count({ where }),
        data_requirements: await prisma.jpDataRequirement.count({ where }),
        table_provenance: await prisma.jpTableProvenance.count({ where }),
        substance_chembl_candidates: await prisma.jpChemblCandidate.count({
          where,
        }),
      }).toEqual(
        Object.fromEntries(
          Object.entries(reference).map(([table, rows]) => [table, rows.length])
        )
      );
      // 휴대 상한 82종은 모두 물질 행에 이어진다(외래 키를 따라 읽는다).
      const limits = await prisma.jpCarryLimitLaw.findMany({
        where,
        include: { substance: true },
      });
      expect(limits).toHaveLength(82);
      expect(limits.every((limit) => limit.substance !== null)).toBe(true);
      // 초안 71개는 확정 규칙·흡수·삭제 중 정확히 한 곳에 있다(외래 키를 따라 읽는다).
      const drafts = await prisma.jpDraftRule.findMany({
        where,
        include: {
          jpCuratedRuleMergeRows: true,
          jpCuratedDroppedRows: true,
        },
      });
      const curatedIds = new Set(
        (await prisma.jpCuratedRule.findMany({ where })).map((r) => r.ruleId)
      );
      expect(drafts).toHaveLength(71);
      for (const draft of drafts) {
        const places =
          (curatedIds.has(draft.ruleId) ? 1 : 0) +
          draft.jpCuratedRuleMergeRows.length +
          draft.jpCuratedDroppedRows.length;
        expect(places).toBe(1);
      }
      // 해석에 기댄 결정에 묶인 규칙 조회는 정책 JSON에서 읽은 결과와 같다.
      expect(
        await findInterpretationBoundRules(prisma, release.jpReferenceSetId!)
      ).toEqual(interpretationBoundRules(reference));
      // ChEMBL 후보는 모두 미검증이고 릴리스가 적혀 있다.
      expect(
        await prisma.jpChemblCandidate.count({
          where: { ...where, OR: [{ verified: true }, { chemblRelease: "" }] },
        })
      ).toBe(0);
      // 다른 커밋이어도 내용이 같으면 같은 묶음을 쓴다.
      const second = await storePolicyRelease(prisma, {
        commitSha: commit(),
        policy,
        environment: `test-${commit().slice(0, 8)}`,
      });
      const again = await prisma.policyRelease.findUniqueOrThrow({
        where: { id: second.id },
        select: { jpReferenceSetId: true },
      });
      expect(again.jpReferenceSetId).toBe(release.jpReferenceSetId);
    });
  },
  120_000
);
