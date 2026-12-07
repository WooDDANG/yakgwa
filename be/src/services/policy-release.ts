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

export type PolicyReleaseStatus =
  | { status: "ready"; releaseId: string; policyCommitSha: string }
  | {
      status:
        "not_configured" | "no_active_release" | "mismatch" | "unavailable";
    };

export type CheckPolicyRelease = () => Promise<PolicyReleaseStatus>;

// 확정된 결과(ready·no_active_release·mismatch·not_configured)만 프로세스 수명 동안 고정한다.
// 조회 불가(unavailable)와 확인 중 발생한 오류는 고정하지 않고 다음 요청에서
// 다시 확인하며, 진행 중인 확인은 동시에 들어온 요청이 함께 기다린다.
function pinPolicyRelease(
  check: CheckPolicyRelease,
  logger: Logger
): CheckPolicyRelease {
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

interface PolicyQueries {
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

export function createPolicyReleaseQueries(
  repository: PolicyQueries,
  environment: string,
  expectedCommit: string | undefined,
  logger: Logger = silentLogger
) {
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

  /** 활성 정책 버전으로 조회하고, 조회 이름·소요 시간·결과 요약을 debug로 남긴다. */
  async function withReadyRelease<T>(
    useCase: string,
    load: (releaseId: string) => Promise<T>,
    summarize: (value: T) => object = () => ({})
  ) {
    const release = await checkPolicyRelease();
    if (release.status !== "ready") {
      logger.warn(
        { useCase, policyRelease: release.status },
        "활성 정책 버전을 쓸 수 없어 요청을 거절합니다"
      );
      return null;
    }
    const startedAt = performance.now();
    const value = await load(release.releaseId);
    logger.debug(
      {
        useCase,
        releaseId: release.releaseId,
        durationMs: Math.round(performance.now() - startedAt),
        ...summarize(value),
      },
      "정책 데이터 조회 완료"
    );
    return value;
  }

  return {
    checkPolicyRelease,
    listDestinations: () =>
      withReadyRelease(
        "listDestinations",
        async (releaseId) => {
          const data = await repository.loadDestinationRegulations(releaseId);
          return data && effectiveDestinations(data);
        },
        (codes) => ({ count: codes?.length ?? null })
      ),
    loadAssessments: (medicationIds: readonly string[], destination: string) =>
      withReadyRelease(
        "loadAssessments",
        (releaseId) =>
          repository.loadAssessments(releaseId, medicationIds, destination),
        (batch) => ({
          requested: medicationIds.length,
          found: batch?.medications.size ?? null,
        })
      ),
    loadMedicationDetail: (medicationId: string) =>
      withReadyRelease(
        "loadMedicationDetail",
        async (releaseId) => {
          const detail = await repository.loadMedicationDetail(
            releaseId,
            medicationId
          );
          return detail === "medication_not_found"
            ? detail
            : describeMedication(detail.medication, detail.data, detail.rules);
        },
        (detail) => ({ found: detail !== "medication_not_found" })
      ),
    // 검색어는 여행자 입력이라 남기지 않고 결과 수만 남긴다.
    searchMedications: (query: string) =>
      withReadyRelease(
        "searchMedications",
        (releaseId) => repository.searchMedications(releaseId, query),
        (medications) => ({ count: medications.length })
      ),
  };
}

export type LoadMedicationDetail = (
  medicationId: string
) => Promise<MedicationDetail | "medication_not_found" | null>;

export type SearchMedications = (
  query: string
) => Promise<MedicationSearchResult[] | null>;
