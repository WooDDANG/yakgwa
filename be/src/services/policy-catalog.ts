import { silentLogger, type Logger } from "../config/logger.js";
import { describeMedication } from "../policies/medication-detail.js";
import type { AssessmentBatch } from "../entity/assessment.js";
import type { ActivePolicyRelease } from "../entity/policy-release.js";
import {
  isRegulationEffective,
  type DestinationRegulations,
} from "../entity/regulation.js";
import type { MedicationSearchResult } from "../entity/medication-search.js";
import type {
  MedicationDetail,
  MedicationDetailData,
} from "../entity/medication-detail.js";
import { fail, ok, type Result } from "./result.js";

export type PolicyReleaseStatus =
  | { status: "ready"; releaseId: string; policyCommitSha: string }
  | {
      status:
        "not_configured" | "no_active_release" | "mismatch" | "unavailable";
    };

/** 활성 정책 버전을 쓸 수 없을 때의 실패 */
export type PolicyUnavailable = "policy_release_unavailable";

/**
 * 활성 정책 버전에 묶인 조회. 활성 정책 버전을 확인해 고정하고, 쓸 수 없으면
 * 모든 조회가 policy_release_unavailable로 실패한다.
 */
export interface PolicyCatalog {
  /** 활성 정책 버전 상태. 내부 점검 경로가 그대로 보여 준다. */
  checkPolicyRelease(): Promise<PolicyReleaseStatus>;
  /** 정책 버전 검토일에 시행 중인 규정이 있는 목적지 나라 코드(정렬, 중복 없음) */
  listDestinations(): Promise<Result<string[], PolicyUnavailable>>;
  searchMedications(
    query: string
  ): Promise<Result<MedicationSearchResult[], PolicyUnavailable>>;
  loadMedicationDetail(
    medicationId: string
  ): Promise<
    Result<MedicationDetail, PolicyUnavailable | "medication_not_found">
  >;
  /** 요청한 품목의 검토 품목 데이터와 목적지 규정. 정책 버전에 없는 품목은 배치에서 빠진다. */
  loadAssessments(
    medicationIds: readonly string[],
    destination: string
  ): Promise<Result<AssessmentBatch, PolicyUnavailable>>;
}

/** 정책 카탈로그가 저장소에 요구하는 정책 버전 ID 기반 조회 계약 */
export interface PolicyCatalogRepository {
  findActiveRelease(environment: string): Promise<ActivePolicyRelease | null>;
  loadDestinationRegulations(
    releaseId: string
  ): Promise<DestinationRegulations | null>;
  loadAssessments(
    releaseId: string,
    medicationIds: readonly string[],
    destination: string
  ): Promise<AssessmentBatch | null>;
  loadMedicationDetail(
    releaseId: string,
    medicationId: string
  ): Promise<MedicationDetailData | "medication_not_found">;
  searchMedications(
    releaseId: string,
    query: string
  ): Promise<MedicationSearchResult[]>;
}

// 확정된 결과(ready·no_active_release·mismatch·not_configured)만 프로세스 수명 동안 고정한다.
// 조회 불가(unavailable)와 확인 중 발생한 오류는 고정하지 않고 다음 요청에서
// 다시 확인하며, 진행 중인 확인은 동시에 들어온 요청이 함께 기다린다.
function pinPolicyRelease(
  check: () => Promise<PolicyReleaseStatus>,
  logger: Logger
) {
  let pending: Promise<PolicyReleaseStatus> | undefined;
  return () => {
    pending ??= check()
      .catch((error: unknown): PolicyReleaseStatus => {
        logger.error({ err: error }, "활성 정책 버전을 확인하지 못했습니다");
        return { status: "unavailable" };
      })
      .then((status) => {
        if (status.status === "unavailable") pending = undefined;
        return status;
      });
    return pending;
  };
}

/** 정책 버전 검토일에 시행 중인 규정이 있는 목적지 나라 코드를 중복 없이 정렬한다. */
function effectiveDestinations({
  reviewedOn,
  regulations,
}: DestinationRegulations) {
  const codes = regulations
    .filter((rule) => isRegulationEffective(rule, reviewedOn))
    .map(({ countryCode }) => countryCode);
  return [...new Set(codes)].sort();
}

/** 정책 버전이 준비되지 않았거나 고정한 정책 버전이 사라져 조회할 수 없다. */
const releaseUnavailable = fail("policy_release_unavailable");

export function createPolicyCatalog(
  repository: PolicyCatalogRepository,
  environment: string,
  expectedCommit: string | undefined,
  logger: Logger = silentLogger
): PolicyCatalog {
  const checkPolicyRelease = pinPolicyRelease(async () => {
    if (!expectedCommit) return { status: "not_configured" };
    const release = await repository.findActiveRelease(environment);
    if (!release) {
      logger.warn({ environment }, "활성 정책 버전이 없습니다");
      return { status: "no_active_release" };
    }
    if (release.policyCommitSha !== expectedCommit) {
      logger.warn(
        { environment, expectedCommit },
        "활성 정책 버전이 실행본 커밋과 다릅니다"
      );
      return { status: "mismatch" };
    }
    logger.info(
      { releaseId: release.id, policyCommitSha: release.policyCommitSha },
      "활성 정책 버전을 확인했습니다"
    );
    return {
      status: "ready",
      releaseId: release.id,
      policyCommitSha: release.policyCommitSha,
    };
  }, logger);

  /**
   * 활성 정책 버전으로 조회하고, 조회 이름·소요 시간·결과 요약을 debug로 남긴다.
   * 정책 버전을 쓸 수 없으면 조회하지 않고 policy_release_unavailable로 실패한다.
   */
  async function withReadyRelease<T, Failure extends string>(
    useCase: string,
    load: (releaseId: string) => Promise<Result<T, Failure>>,
    summarize: (result: Result<T, Failure>) => object = () => ({})
  ): Promise<Result<T, Failure | PolicyUnavailable>> {
    const release = await checkPolicyRelease();
    if (release.status !== "ready") {
      logger.warn(
        { useCase, policyRelease: release.status },
        "활성 정책 버전을 쓸 수 없어 요청을 거절합니다"
      );
      return releaseUnavailable;
    }
    const startedAt = performance.now();
    const result = await load(release.releaseId);
    logger.debug(
      {
        useCase,
        releaseId: release.releaseId,
        durationMs: Math.round(performance.now() - startedAt),
        ...summarize(result),
      },
      "정책 데이터 조회 완료"
    );
    return result;
  }

  return {
    checkPolicyRelease,
    listDestinations: () =>
      withReadyRelease(
        "listDestinations",
        async (releaseId) => {
          const data = await repository.loadDestinationRegulations(releaseId);
          return data ? ok(effectiveDestinations(data)) : releaseUnavailable;
        },
        (result) => ({ count: result.ok ? result.value.length : null })
      ),
    loadAssessments: (medicationIds, destination) =>
      withReadyRelease(
        "loadAssessments",
        async (releaseId) => {
          const batch = await repository.loadAssessments(
            releaseId,
            medicationIds,
            destination
          );
          return batch ? ok(batch) : releaseUnavailable;
        },
        (result) => ({
          requested: medicationIds.length,
          found: result.ok ? result.value.medications.size : null,
        })
      ),
    loadMedicationDetail: (medicationId) =>
      withReadyRelease(
        "loadMedicationDetail",
        async (releaseId) => {
          const detail = await repository.loadMedicationDetail(
            releaseId,
            medicationId
          );
          return detail === "medication_not_found"
            ? fail(detail)
            : ok(
                describeMedication(detail.medication, detail.data, detail.rules)
              );
        },
        (result) => ({ found: result.ok })
      ),
    // 검색어는 여행자 입력이라 남기지 않고 결과 수만 남긴다.
    searchMedications: (query) =>
      withReadyRelease(
        "searchMedications",
        async (releaseId) =>
          ok(await repository.searchMedications(releaseId, query)),
        (result) => ({ count: result.ok ? result.value.length : null })
      ),
  };
}
