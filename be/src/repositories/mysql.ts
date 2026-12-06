import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../generated/prisma/client.js";
import type { AssessmentData } from "../entity/assessment.js";
import type { MedicationSearchResult } from "../entity/medication-search.js";

export function createMysqlRepository(databaseUrl: string) {
  const adapter = new PrismaMariaDb(databaseUrl);
  const prisma = new PrismaClient({ adapter });

  return {
    async findActiveRelease(environment: string, expectedCommit: string) {
      const service = await prisma.serviceEnvironment.findUnique({
        where: { id: environment },
        select: {
          activeRelease: { select: { id: true, policyCommitSha: true } },
        },
      });
      const release = service?.activeRelease;
      return release?.policyCommitSha === expectedCommit ? release : null;
    },
    async listDestinations(releaseId: string): Promise<string[] | null> {
      const release = await prisma.policyRelease.findUnique({
        where: { id: releaseId },
        select: {
          reviewedOn: true,
          regulations: {
            where: { regulationVersion: { direction: "IMPORT" } },
            select: {
              regulationVersion: {
                select: {
                  countryCode: true,
                  effectiveFrom: true,
                  effectiveTo: true,
                },
              },
            },
          },
        },
      });
      if (!release) return null;
      const codes = release.regulations
        .map(({ regulationVersion }) => regulationVersion)
        .filter(
          ({ effectiveFrom, effectiveTo }) =>
            effectiveFrom <= release.reviewedOn &&
            (effectiveTo === null || effectiveTo >= release.reviewedOn)
        )
        .map(({ countryCode }) => countryCode);
      return [...new Set(codes)].sort();
    },
    async loadAssessment(
      releaseId: string,
      medicationId: string,
      destination: string
    ): Promise<AssessmentData | "unsupported_medication"> {
      const entry = await prisma.releaseMedication.findUnique({
        where: {
          policyReleaseId_medicationId: {
            policyReleaseId: releaseId,
            medicationId,
          },
        },
        select: {
          medicationVersion: {
            include: { ingredients: { include: { ingredient: true } } },
          },
          policyRelease: {
            select: {
              policyCommitSha: true,
              reviewedOn: true,
              regulations: {
                where: {
                  regulationVersion: { countryCode: destination, direction: "IMPORT" },
                },
                orderBy: { regulationVersionId: "asc" },
                select: {
                  regulationVersion: {
                    include: {
                      targets: true,
                      evidence: {
                        include: {
                          sourceSnapshot: { include: { sourceDocument: true } },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });
      if (!entry) return "unsupported_medication";
      const { medicationVersion, policyRelease } = entry;
      const rules = policyRelease.regulations
        .map(({ regulationVersion }) => regulationVersion)
        .map((rule) => ({
          id: rule.id,
          type: rule.ruleType,
          parameters: rule.parameters,
          effectiveFrom: rule.effectiveFrom.toISOString().slice(0, 10),
          effectiveTo: rule.effectiveTo?.toISOString().slice(0, 10) ?? null,
          targetType: rule.targetType,
          targetMedicationClass: rule.targetMedicationClass,
          targetIngredientIds: rule.targets.map(
            ({ ingredientId }) => ingredientId
          ),
          evidence: rule.evidence.map(({ locator, sourceSnapshot }) => ({
            locator,
            url: sourceSnapshot.sourceDocument.url,
            authority: sourceSnapshot.sourceDocument.authority,
            checkedOn: policyRelease.reviewedOn.toISOString().slice(0, 10),
          })),
        }));
      return {
        policyVersion: releaseId,
        policyCommitSha: policyRelease.policyCommitSha,
        medicationDataVersion: medicationVersion.id,
        reviewedOn: policyRelease.reviewedOn.toISOString().slice(0, 10),
        productName: medicationVersion.productName,
        imageUrl: medicationVersion.imageUrl,
        medicationClass: medicationVersion.medicationClass,
        ingredients: medicationVersion.ingredients.map((item) => ({
          ingredientId: item.ingredientId,
          whoInn: item.ingredient.whoInn,
          amount: item.amount?.toString() ?? null,
          amountUnit: item.amountUnit,
          basisQuantity: item.basisQuantity.toString(),
          basisUnit: item.basisUnit,
        })),
        rules,
      };
    },
    async searchMedications(
      releaseId: string,
      query: string
    ): Promise<MedicationSearchResult[]> {
      const entries = await prisma.releaseMedication.findMany({
        where: {
          policyReleaseId: releaseId,
          medicationVersion: {
            productName: { contains: query.replace(/[\\%_]/g, "\\$&") },
          },
        },
        orderBy: [
          { medicationVersion: { productName: "asc" } },
          { medicationId: "asc" },
        ],
        take: 50,
        select: {
          medicationId: true,
          medicationVersion: {
            select: {
              productName: true,
              manufacturer: true,
              dosageForm: true,
              imageUrl: true,
              ingredients: {
                orderBy: [{ ingredientId: "asc" }, { id: "asc" }],
                select: {
                  ingredient: { select: { whoInn: true } },
                  amount: true,
                  amountUnit: true,
                  basisQuantity: true,
                  basisUnit: true,
                },
              },
            },
          },
        },
      });
      return entries.map(({ medicationId, medicationVersion }) => ({
        medicationId,
        productName: medicationVersion.productName,
        manufacturer: medicationVersion.manufacturer,
        dosageForm: medicationVersion.dosageForm,
        imageUrl: medicationVersion.imageUrl,
        strengths: medicationVersion.ingredients.map(
          ({ ingredient, ...strength }) => ({
            whoInn: ingredient.whoInn,
            amount: strength.amount?.toString() ?? null,
            amountUnit: strength.amountUnit,
            basisQuantity: strength.basisQuantity.toString(),
            basisUnit: strength.basisUnit,
          })
        ),
      }));
    },
    async check() {
      await prisma.$queryRaw`SELECT 1`;
    },
    close: () => prisma.$disconnect(),
  };
}
