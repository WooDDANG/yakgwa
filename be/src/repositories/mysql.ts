import { isRegulationEffective } from "../entity/regulation.js";
import { z } from "zod";
import { createAssessmentHistoryRepository } from "./assessment-history.js";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../generated/prisma/client.js";
import type { AssessmentData } from "../entity/assessment.js";
import type { NextActions } from "../entity/regulation.js";
import { decisionStatuses } from "../entity/decision-status.js";
import {
  countryCodePattern,
  destinationClasses,
  destinationClassFor,
  type DestinationClassesByCountry,
} from "../entity/destination-class.js";
import type { MedicationSearchResult } from "../entity/medication-search.js";

// regulation_version.next_actions JSON. 적재기가 검증해 넣지만, 읽을 때도 형식을 확인한 뒤 좁힌다.
const storedNextActions = z
  .partialRecord(z.enum(decisionStatuses), z.string())
  .nullable() satisfies z.ZodType<NextActions>;
// medication_version.destination_classes JSON. 나라 코드 → 목적지 분류.
const storedDestinationClasses = z
  .record(z.string().regex(countryCodePattern), z.enum(destinationClasses))
  .nullable() satisfies z.ZodType<DestinationClassesByCountry | null>;

export function createMysqlRepository(databaseUrl: string) {
  const adapter = new PrismaMariaDb(databaseUrl);
  const prisma = new PrismaClient({ adapter });

  async function loadReleaseMedication(
    releaseId: string,
    medicationId: string,
    destination?: string
  ) {
    const entry = await prisma.releaseMedication.findUnique({
      where: {
        policyReleaseId_medicationId: {
          policyReleaseId: releaseId,
          medicationId,
        },
      },
      select: {
        medicationVersion: {
          include: {
            catalogEntry: { select: { approvedDosage: true } },
            ingredients: { include: { ingredient: true } },
          },
        },
        policyRelease: {
          select: {
            policyCommitSha: true,
            reviewedOn: true,
            regulations: {
              where: {
                regulationVersion: {
                  countryCode: destination,
                  direction: "IMPORT",
                },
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
    if (!entry) return null;
    const { medicationVersion, policyRelease } = entry;
    const rules = policyRelease.regulations
      .map(({ regulationVersion }) => regulationVersion)
      .map((rule) => ({
        countryCode: rule.countryCode,
        rule: {
          id: rule.id,
          type: rule.ruleType,
          parameters: rule.parameters,
          effectiveFrom: rule.effectiveFrom.toISOString().slice(0, 10),
          effectiveTo: rule.effectiveTo?.toISOString().slice(0, 10) ?? null,
          targetType: rule.targetType,
          targetMedicationClass: rule.targetMedicationClass,
          targetDestinationClass: rule.targetDestinationClass,
          targetIngredientIds: rule.targets.map(
            ({ ingredientId }) => ingredientId
          ),
          evidence: rule.evidence.map(({ locator, sourceSnapshot }) => ({
            locator,
            url: sourceSnapshot.sourceDocument.url,
            authority: sourceSnapshot.sourceDocument.authority,
            checkedOn: policyRelease.reviewedOn.toISOString().slice(0, 10),
          })),
          nextActions: storedNextActions.parse(rule.nextActions),
        },
      }));
    const destinationClasses = storedDestinationClasses.parse(
      medicationVersion.destinationClasses
    );
    const data: AssessmentData = {
      policyVersion: releaseId,
      policyCommitSha: policyRelease.policyCommitSha,
      medicationDataVersion: medicationVersion.id,
      reviewedOn: policyRelease.reviewedOn.toISOString().slice(0, 10),
      productName: medicationVersion.productName,
      imageUrl: medicationVersion.imageUrl,
      medicationClass: medicationVersion.medicationClass,
      maxDaily:
        medicationVersion.maxDailyQuantity && medicationVersion.maxDailyUnit
          ? {
              quantity: medicationVersion.maxDailyQuantity.toString(),
              unit: medicationVersion.maxDailyUnit,
            }
          : null,
      destinationClasses,
      destinationClass: destinationClassFor(destinationClasses, destination),
      ingredients: medicationVersion.ingredients.map((item) => ({
        ingredientId: item.ingredientId,
        whoInn: item.ingredient.whoInn,
        amount: item.amount?.toString() ?? null,
        amountUnit: item.amountUnit,
        basisQuantity: item.basisQuantity.toString(),
        basisUnit: item.basisUnit,
        percentage: item.percentage?.toString() ?? null,
      })),
      rules: rules.map(({ rule }) => rule),
    };

    return { data, medicationVersion, rules };
  }

  return {
    history: createAssessmentHistoryRepository(prisma),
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
        .filter((rule) => isRegulationEffective(rule, release.reviewedOn))
        .map(({ countryCode }) => countryCode);
      return [...new Set(codes)].sort();
    },
    async loadAssessment(
      releaseId: string,
      medicationId: string,
      destination: string
    ) {
      const entry = await loadReleaseMedication(
        releaseId,
        medicationId,
        destination
      );
      return entry?.data ?? ("unsupported_medication" as const);
    },
    async loadMedicationDetail(releaseId: string, medicationId: string) {
      const entry = await loadReleaseMedication(releaseId, medicationId);
      if (!entry) return "medication_not_found" as const;
      const { data, medicationVersion, rules } = entry;
      return {
        medication: {
          medicationId,
          productName: data.productName,
          manufacturer: medicationVersion.manufacturer,
          dosageForm: medicationVersion.dosageForm,
          medicationClass: medicationVersion.medicationClass,
          approvedDosage: medicationVersion.catalogEntry.approvedDosage,
          category: medicationVersion.category,
          imageUrl: medicationVersion.imageUrl,
          strengths: data.ingredients.map(
            ({ whoInn, amount, amountUnit, basisQuantity, basisUnit }) => ({
              whoInn,
              amount,
              amountUnit,
              basisQuantity,
              basisUnit,
            })
          ),
        },
        data,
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
              category: true,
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
        category: medicationVersion.category,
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

export type MysqlRepository = ReturnType<typeof createMysqlRepository>;
