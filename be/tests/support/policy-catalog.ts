import type {
  AssessmentMedicationData,
  AssessmentRule,
} from "../../src/entity/assessment.js";
import type { CountryCoverage } from "../../src/entity/coverage.js";
import { destinationClassFor } from "../../src/entity/destination-class.js";
import type { MedicationSearchResult } from "../../src/entity/medication-search.js";
import type { Logger } from "../../src/config/logger.js";
import {
  createPolicyCatalog,
  type PolicyCatalog,
  type PolicyCatalogRepository,
} from "../../src/services/policy-catalog.js";

export const testPolicyCommitSha = "a".repeat(40);

/** in-memory 정책 카탈로그에 넣는 품목 한 건 */
export interface FixtureMedication {
  medicationId: string;
  /** 판정·상세에 쓰는 검토 품목 데이터. 목적지 분류는 판정 목적지로 정한다. */
  data: Omit<
    AssessmentMedicationData,
    "destinationClass" | "medicationDataVersion"
  > & { medicationDataVersion?: string };
  /** 검색 결과와 상세에만 보이는 품목 정보 */
  manufacturer?: string | null;
  dosageForm?: string | null;
  category?: string | null;
  approvedDosage?: string | null;
}

/** in-memory 정책 카탈로그의 데이터: 현재 정책의 품목·규정 */
export interface PolicyFixture {
  /** 현재 정책의 상태 해시 자리. null이면 적재한 현재 정책이 없다. */
  release?: { id: string; policyCommitSha: string } | null;
  reviewedOn?: string;
  medications?: FixtureMedication[];
  regulations?: { countryCode: string; rule: AssessmentRule }[];
  /** 나라 코드 → 영역별 coverage */
  coverage?: Record<string, Partial<CountryCoverage>>;
}

function strengthsOf({
  data,
}: FixtureMedication): MedicationSearchResult["strengths"] {
  return data.ingredients.map(
    ({ whoInn, amount, amountUnit, basisQuantity, basisUnit }) => ({
      whoInn,
      amount,
      amountUnit,
      basisQuantity,
      basisUnit,
    })
  );
}

function searchResultOf(medication: FixtureMedication): MedicationSearchResult {
  return {
    medicationId: medication.medicationId,
    productName: medication.data.productName,
    manufacturer: medication.manufacturer ?? null,
    dosageForm: medication.dosageForm ?? null,
    category: medication.category ?? null,
    imageUrl: medication.data.imageUrl ?? null,
    strengths: strengthsOf(medication),
  };
}

/**
 * 정책 카탈로그 저장소의 in-memory 구현. MySQL 저장소와 같은 계약으로 fixture를 돌려준다.
 */
export function inMemoryPolicyRepository({
  release = { id: "release-1", policyCommitSha: testPolicyCommitSha },
  reviewedOn = "2026-12-04",
  medications = [],
  regulations = [],
  coverage = {},
}: PolicyFixture = {}): PolicyCatalogRepository {
  const policy = release && {
    policyVersion: release.id,
    policyCommitSha: release.policyCommitSha,
    reviewedOn,
  };
  const dataOf = (medication: FixtureMedication, destination?: string) => ({
    ...medication.data,
    medicationDataVersion:
      medication.data.medicationDataVersion ??
      `${medication.medicationId}-version`,
    destinationClass: destinationClassFor(
      medication.data.destinationClasses,
      destination
    ),
  });

  return {
    async findCurrentStateHash() {
      return release?.id ?? null;
    },
    async loadDestinations() {
      if (!policy) return null;
      return [
        ...new Set(regulations.map(({ countryCode }) => countryCode)),
      ].sort();
    },
    async loadReferenceSources() {
      if (!policy) return null;
      const byUrl = new Map<
        string,
        { id: string; authority: string; url: string; checkedOn: string }
      >();
      for (const { rule } of regulations) {
        for (const ev of rule.evidence) {
          if (!byUrl.has(ev.url)) {
            byUrl.set(ev.url, {
              id: ev.url,
              authority: ev.authority ?? "",
              url: ev.url,
              checkedOn: ev.checkedOn ?? reviewedOn,
            });
          }
        }
      }
      const destination = regulations[0]?.countryCode ?? "JP";
      return {
        sources: [...byUrl.values()].sort((a, b) => a.id.localeCompare(b.id)),
        policyVersion: policy.policyVersion,
        reviewedOn: policy.reviewedOn,
        medicationDataVersion:
          medications[0]?.data.medicationDataVersion ?? policy.reviewedOn,
        destination,
        coverage: coverage[destination] ?? {},
      };
    },
    async loadAssessments(destination) {
      if (!policy) return null;
      return {
        policy: {
          ...policy,
          coverage: coverage[destination] ?? {},
          rules: regulations
            .filter(({ countryCode }) => countryCode === destination)
            .map(({ rule }) => rule),
        },
        medications: new Map(
          medications.map((medication) => [
            medication.medicationId.toLowerCase(),
            dataOf(medication, destination),
          ])
        ),
      };
    },
    async loadCatalogMedications() {
      if (!policy) return null;
      return { medications: [], linkedMaterialCodes: new Set<string>() };
    },
    async loadMedicationDetail(medicationId) {
      if (!policy) return null;
      const medication = medications.find(
        (item) => item.medicationId.toLowerCase() === medicationId.toLowerCase()
      );
      if (!medication) return "medication_not_found";
      return {
        medication: {
          ...searchResultOf(medication),
          medicationId,
          medicationClass: medication.data.medicationClass,
          approvedDosage: medication.approvedDosage ?? null,
        },
        data: { ...policy, ...dataOf(medication) },
        rules: regulations,
      };
    },
    async searchMedications(query) {
      if (!policy) return null;
      return medications
        .filter(({ data }) => data.productName.includes(query))
        .sort(
          (a, b) =>
            a.data.productName.localeCompare(b.data.productName) ||
            a.medicationId.localeCompare(b.medicationId)
        )
        .map(searchResultOf);
    },
  };
}

export interface InMemoryCatalogOptions {
  /** 저장소 조회를 바꿔 끼운다. 저장소 오류를 재현할 때 쓴다. */
  repository?: Partial<PolicyCatalogRepository>;
  logger?: Logger;
}

/** fixture 데이터로 동작하는 정책 카탈로그. 조회 로직은 운영 구현과 같다. */
export function inMemoryPolicyCatalog(
  fixture: PolicyFixture = {},
  { repository, logger }: InMemoryCatalogOptions = {}
): PolicyCatalog {
  return createPolicyCatalog(
    { ...inMemoryPolicyRepository(fixture), ...repository },
    logger
  );
}
