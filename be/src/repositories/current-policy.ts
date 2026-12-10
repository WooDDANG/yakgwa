import {
  toCurrentPolicySnapshot,
  type CurrentPolicySnapshot,
} from "../entity/current-policy.js";
import { toAssessmentMedication } from "../entity/assessment-input.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import {
  storedClassifications,
  storedCoverage,
  storedEvidence,
  storedNextActions,
  storedTargetIngredients,
  toMedicationView,
  toUtcDate,
} from "./mysql-mappers.js";

export function createCurrentPolicyRepository(prisma: PrismaClient) {
  return {
    /**
     * 현재 정책 한 벌을 한 시점의 스냅샷으로 읽는다. 아직 적재하지 않았으면 null이다.
     * shortcut: 매번 전체를 읽는다. 검토 품목이 수천 개가 되면 필요한 품목만 읽고 상태 해시를 저장한다.
     */
    load(): Promise<CurrentPolicySnapshot | null> {
      return prisma.$transaction(
        async (db) => {
          const state = await db.currentPolicyState.findUnique({
            where: { id: 1 },
          });
          if (!state) return null;
          const countries = await db.currentCountryPolicy.findMany();
          const groups = await db.currentIngredientGroup.findMany();
          const regulations = (await db.currentRegulation.findMany()).map(
            (row) => ({ row, evidence: storedEvidence.parse(row.evidenceJson) })
          );
          const medications = await db.currentMedication.findMany({
            include: { medicationVersion: true },
          });
          const evidence = regulations.flatMap((item) => item.evidence);
          const sources = await db.sourceDocument.findMany({
            where: { id: { in: evidence.map((item) => item.sourceId) } },
          });
          const snapshots = new Map(
            (
              await db.sourceSnapshot.findMany({
                where: {
                  id: { in: evidence.map((item) => item.sourceSnapshotId) },
                },
              })
            ).map((snapshot) => [snapshot.id, snapshot])
          );
          const sourceIds = new Set(sources.map((source) => source.id));

          return toCurrentPolicySnapshot({
            reviewedOn: toUtcDate(state.reviewedOn),
            countries: countries.map((row) => ({
              countryCode: row.countryCode,
              coverage: storedCoverage.parse({ row: row.coverageJson }).row!,
              classifications:
                row.classificationJson === null
                  ? null
                  : storedClassifications.parse({
                      row: row.classificationJson,
                    })!.row!,
              ingredientLinks: row.ingredientLinkJson,
            })),
            groups: groups.map((row) => ({
              name: row.name,
              ingredients: storedTargetIngredients.parse(row.ingredientsJson),
            })),
            regulations: regulations.map(({ row, evidence }) => {
              return {
                regulationId: row.regulationId,
                countryCode: row.countryCode,
                direction: row.direction,
                targetType: row.targetType,
                targetMedicationClass: row.targetMedicationClass,
                targetDestinationClass: row.targetDestinationClass,
                ingredientGroupName: row.ingredientGroupName,
                ruleType: row.ruleType,
                parameters: row.parameters,
                targetIngredientIds: storedTargetIngredients.parse(
                  row.targetIngredientsJson
                ),
                nextActions: storedNextActions.parse(row.nextActions),
                evidence: evidence.map(({ sourceSnapshotId, ...item }) => {
                  const snapshot = snapshots.get(sourceSnapshotId);
                  if (
                    snapshot?.sourceDocumentId !== item.sourceId ||
                    !sourceIds.has(item.sourceId)
                  ) {
                    throw new Error(
                      `${row.regulationId}: 근거 스냅샷(${item.sourceId})을 찾지 못함`
                    );
                  }
                  return { ...item, sourceSha256: snapshot.sourceSha256 };
                }),
              };
            }),
            sources,
            medications: medications.map((row) => ({
              medicationId: row.medicationId,
              data: toAssessmentMedication(
                toMedicationView(row.medicationVersion)
              ),
            })),
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
      );
    },
  };
}
