import { silentLogger, type Logger } from "../config/logger.js";
import { assessCoverage } from "../policies/coverage.js";
import { describeMedication } from "../policies/medication-detail.js";
import { assessmentScope } from "../policies/scope.js";
import {
  assessmentDisclaimer,
  type AssessmentBatch,
} from "../entity/assessment.js";
import type { AssessmentScope } from "../entity/assessment-result.js";
import type { CountryCoverage } from "../entity/coverage.js";
import type { CatalogMedication } from "../policies/catalog-assessment.js";
import type { MedicationSearchResult } from "../entity/medication-search.js";
import type {
  MedicationDetail,
  MedicationDetailData,
} from "../entity/medication-detail.js";
import { fail, ok, type Result } from "./result.js";

export type PolicyReleaseStatus =
  | { status: "ready"; releaseId: string; policyCommitSha: string }
  | {
      status: "no_active_release" | "unavailable";
    };

/** 현재 정책을 쓸 수 없을 때의 실패 */
export type PolicyUnavailable = "policy_release_unavailable";

/** 정책 밖 카탈로그 품목과, 일본 규제 목록 물질에 연결된 식약처 성분(원료코드) 집합 */
export interface CatalogBatch {
  medications: CatalogMedication[];
  linkedMaterialCodes: ReadonlySet<string>;
}

/** 현재 정책에서 사용된 공식 출처 문서 한 건 */
export interface PolicyReferenceSource {
  id: string;
  authority: string;
  url: string;
  checkedOn: string;
}

/** 현재 정책의 공식 출처와 주의 사항 안내용 정책 메타데이터 */
export interface PolicyReferenceSummary {
  sources: PolicyReferenceSource[];
  policy: {
    policyVersion: string;
    reviewedOn: string;
    medicationDataVersion: string;
    disclaimer: string;
    coverage: ReturnType<typeof assessCoverage>;
    scope: AssessmentScope;
  };
}

/** 저장소가 정책 출처·메타데이터 조회로 돌려주는 원시 값 */
export interface PolicyReferenceSourceData {
  sources: PolicyReferenceSource[];
  policyVersion: string;
  reviewedOn: string;
  medicationDataVersion: string;
  destination: string;
  coverage: Partial<CountryCoverage>;
}

/**
 * 현재 승인 정책(ADR-0018) 조회. 정책을 고정하지 않고 요청마다 읽으며, 아직 적재하지 않았으면
 * 모든 조회가 policy_release_unavailable로 실패한다.
 */
export interface PolicyCatalog {
  /** 현재 정책 상태. 내부 점검 경로가 그대로 보여 준다. 정책 버전 자리에는 상태 해시를 둔다. */
  checkPolicyRelease(): Promise<PolicyReleaseStatus>;
  /** 현재 입국 규정이 있는 목적지 나라 코드(정렬, 중복 없음) */
  listDestinations(): Promise<Result<string[], PolicyUnavailable>>;
  /** 현재 정책에 사용된 모든 공식 출처와 정책 메타데이터 */
  listReferenceSources(): Promise<
    Result<PolicyReferenceSummary, PolicyUnavailable>
  >;
  searchMedications(
    query: string
  ): Promise<Result<MedicationSearchResult[], PolicyUnavailable>>;
  loadMedicationDetail(
    medicationId: string
  ): Promise<
    Result<MedicationDetail, PolicyUnavailable | "medication_not_found">
  >;
  /** 검토 품목 데이터와 목적지 규정. 현재 정책에 없는 품목은 배치에 없다. */
  loadAssessments(
    destination: string
  ): Promise<Result<AssessmentBatch, PolicyUnavailable>>;
  /** 현재 정책에 없는 품목을 카탈로그(허가 상태 정상)에서 찾는다. 카탈로그에도 없는 품목은 결과에 빠진다. */
  loadCatalogMedications(
    destination: string,
    medicationIds: string[]
  ): Promise<Result<CatalogBatch, PolicyUnavailable>>;
}

/** 정책 카탈로그가 저장소에 요구하는 조회 계약. 현재 정책이 없으면 null이다. */
export interface PolicyCatalogRepository {
  findCurrentStateHash(): Promise<string | null>;
  loadDestinations(): Promise<string[] | null>;
  loadReferenceSources(): Promise<PolicyReferenceSourceData | null>;
  loadAssessments(destination: string): Promise<AssessmentBatch | null>;
  loadCatalogMedications(
    destination: string,
    medicationIds: string[]
  ): Promise<CatalogBatch | null>;
  loadMedicationDetail(
    medicationId: string
  ): Promise<MedicationDetailData | "medication_not_found" | null>;
  searchMedications(query: string): Promise<MedicationSearchResult[] | null>;
}

export function createPolicyCatalog(
  repository: PolicyCatalogRepository,
  logger: Logger = silentLogger
): PolicyCatalog {
  /** 조회하고, 조회 이름·소요 시간·결과 요약을 debug로 남긴다. 현재 정책이 없으면 실패한다. */
  async function query<T>(
    useCase: string,
    load: () => Promise<T | null>,
    summarize: (value: T) => object = () => ({})
  ): Promise<Result<T, PolicyUnavailable>> {
    const startedAt = performance.now();
    const value = await load();
    if (value === null) {
      logger.warn(
        { useCase, policyRelease: "no_active_release" },
        "적재한 현재 정책이 없어 요청을 거절합니다"
      );
      return fail("policy_release_unavailable");
    }
    logger.debug(
      {
        useCase,
        durationMs: Math.round(performance.now() - startedAt),
        ...summarize(value),
      },
      "정책 데이터 조회 완료"
    );
    return ok(value);
  }

  return {
    async checkPolicyRelease() {
      try {
        const stateHash = await repository.findCurrentStateHash();
        return stateHash === null
          ? { status: "no_active_release" }
          : {
              status: "ready",
              releaseId: stateHash,
              policyCommitSha: stateHash,
            };
      } catch (error) {
        logger.error({ err: error }, "현재 정책을 확인하지 못했습니다");
        return { status: "unavailable" };
      }
    },
    listDestinations: () =>
      query(
        "listDestinations",
        () => repository.loadDestinations(),
        (codes) => ({ count: codes.length })
      ),
    async listReferenceSources() {
      const loaded = await query(
        "listReferenceSources",
        () => repository.loadReferenceSources(),
        ({ sources }) => ({ count: sources.length })
      );
      if (!loaded.ok) return loaded;
      const {
        sources,
        policyVersion,
        reviewedOn,
        medicationDataVersion,
        destination,
        coverage,
      } = loaded.value;
      return ok({
        sources,
        policy: {
          policyVersion,
          reviewedOn,
          medicationDataVersion,
          disclaimer: assessmentDisclaimer,
          coverage: assessCoverage(coverage),
          scope: assessmentScope(destination),
        },
      });
    },
    loadAssessments: (destination) =>
      query("loadAssessments", () => repository.loadAssessments(destination)),
    loadCatalogMedications: (destination, medicationIds) =>
      query(
        "loadCatalogMedications",
        () => repository.loadCatalogMedications(destination, medicationIds),
        ({ medications }) => ({ count: medications.length })
      ),
    async loadMedicationDetail(medicationId) {
      const loaded = await query("loadMedicationDetail", () =>
        repository.loadMedicationDetail(medicationId)
      );
      if (!loaded.ok) return loaded;
      const detail = loaded.value;
      return detail === "medication_not_found"
        ? fail(detail)
        : ok(describeMedication(detail.medication, detail.data, detail.rules));
    },
    // 검색어는 여행자 입력이라 남기지 않고 결과 수만 남긴다.
    searchMedications: (text) =>
      query(
        "searchMedications",
        () => repository.searchMedications(text),
        (found) => ({ count: found.length })
      ),
  };
}
