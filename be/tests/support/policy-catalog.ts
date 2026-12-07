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

/** in-memory 정책 카탈로그의 데이터: 활성 정책 버전 하나와 그 버전에 묶인 품목·규정 */
export interface PolicyFixture {
  /** 활성 정책 버전. null이면 활성 정책 버전이 없다. */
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
 * 다른 정책 버전 ID로 조회하면 그 정책 버전이 없는 것으로 다룬다.
 */
export function inMemoryPolicyRepository({
  release = { id: "release-1", policyCommitSha: testPolicyCommitSha },
  reviewedOn = "2026-12-04",
  medications = [],
  regulations = [],
  coverage = {},
}: PolicyFixture = {}): PolicyCatalogRepository {
  /** 조회한 정책 버전 ID가 fixture의 정책 버전이면 그 정책 정보를, 아니면 null을 돌려준다. */
  const policyOf = (releaseId: string) =>
    release?.id === releaseId
      ? {
          policyVersion: releaseId,
          policyCommitSha: release.policyCommitSha,
          reviewedOn,
        }
      : null;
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
  const find = (medicationId: string) =>
    medications.find(
      (medication) =>
        medication.medicationId.toLowerCase() === medicationId.toLowerCase()
    );

  return {
    async findActiveRelease() {
      return release;
    },
    async loadDestinationRegulations(releaseId) {
      if (!policyOf(releaseId)) return null;
      return {
        reviewedOn,
        regulations: regulations.map(({ countryCode, rule }) => ({
          countryCode,
          effectiveFrom: rule.effectiveFrom ?? reviewedOn,
          effectiveTo: rule.effectiveTo ?? null,
        })),
      };
    },
    async loadAssessments(releaseId, medicationIds, destination) {
      const policy = policyOf(releaseId);
      if (!policy) return null;
      const found = medicationIds.flatMap(
        (medicationId): [string, AssessmentMedicationData][] => {
          const medication = find(medicationId);
          return medication
            ? [[medicationId.toLowerCase(), dataOf(medication, destination)]]
            : [];
        }
      );
      return {
        policy: {
          ...policy,
          coverage: coverage[destination] ?? {},
          // MySQL 저장소처럼 정책 버전에 있는 품목이 없으면 규정도 읽지 않는다.
          rules: found.length
            ? regulations
                .filter(({ countryCode }) => countryCode === destination)
                .map(({ rule }) => rule)
            : [],
        },
        medications: new Map(found),
      };
    },
    async loadMedicationDetail(releaseId, medicationId) {
      const policy = policyOf(releaseId);
      const medication = find(medicationId);
      if (!policy || !medication) return "medication_not_found";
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
    async searchMedications(releaseId, query) {
      if (!policyOf(releaseId)) return [];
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
  /**
   * 실행본 커밋. 생략하면 활성 정책 버전의 커밋을 써서 정책 버전이 준비된 상태가 된다.
   * null이면 실행본 커밋이 설정되지 않은 상태(not_configured)다.
   */
  expectedCommit?: string | null;
  /** 저장소 조회를 바꿔 끼운다. 저장소 오류를 재현할 때 쓴다. */
  repository?: Partial<PolicyCatalogRepository>;
  logger?: Logger;
}

/** fixture 데이터로 동작하는 정책 카탈로그. 정책 버전 고정과 조회 로직은 운영 구현과 같다. */
export function inMemoryPolicyCatalog(
  fixture: PolicyFixture = {},
  { expectedCommit, repository, logger }: InMemoryCatalogOptions = {}
): PolicyCatalog {
  const commit =
    expectedCommit === undefined
      ? (fixture.release?.policyCommitSha ?? testPolicyCommitSha)
      : (expectedCommit ?? undefined);
  return createPolicyCatalog(
    { ...inMemoryPolicyRepository(fixture), ...repository },
    "test",
    commit,
    logger
  );
}
