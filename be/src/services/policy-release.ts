import { describeMedication } from "../policies/medication-detail.js";
import type { AssessmentBatch } from "../entity/assessment.js";
import type { ActivePolicyRelease } from "../entity/policy-release.js";
import {
  isRegulationEffective,
  type DestinationRegulations,
} from "../entity/regulation.js";
import type {
  MedicationDetailData,
  MedicationSearchResult,
} from "../entity/medication-search.js";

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
function pinPolicyRelease(check: CheckPolicyRelease): CheckPolicyRelease {
  let pending: Promise<PolicyReleaseStatus> | undefined;
  return () => {
    pending ??= check()
      .catch((error: unknown): PolicyReleaseStatus => {
        console.warn("정책 버전 확인 실패", error);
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
  expectedCommit: string | undefined
) {
  const checkPolicyRelease = pinPolicyRelease(async () => {
    if (!expectedCommit) return { status: "not_configured" };
    const release = await repository.findActiveRelease(environment);
    if (!release) return { status: "no_active_release" };
    if (release.policyCommitSha !== expectedCommit) {
      return { status: "mismatch" };
    }
    return {
      status: "ready",
      releaseId: release.id,
      policyCommitSha: release.policyCommitSha,
    };
  });

  async function withReadyRelease<T>(load: (releaseId: string) => Promise<T>) {
    const release = await checkPolicyRelease();
    return release.status === "ready" ? load(release.releaseId) : null;
  }

  return {
    checkPolicyRelease,
    listDestinations: () =>
      withReadyRelease(async (releaseId) => {
        const data = await repository.loadDestinationRegulations(releaseId);
        return data && effectiveDestinations(data);
      }),
    loadAssessments: (medicationIds: readonly string[], destination: string) =>
      withReadyRelease((releaseId) =>
        repository.loadAssessments(releaseId, medicationIds, destination)
      ),
    loadMedicationDetail: (medicationId: string) =>
      withReadyRelease(async (releaseId) => {
        const detail = await repository.loadMedicationDetail(
          releaseId,
          medicationId
        );
        return detail === "medication_not_found"
          ? detail
          : describeMedication(detail.medication, detail.data, detail.rules);
      }),
    searchMedications: (query: string) =>
      withReadyRelease((releaseId) =>
        repository.searchMedications(releaseId, query)
      ),
  };
}

export type LoadMedicationDetail = (
  medicationId: string
) => Promise<
  ReturnType<typeof describeMedication> | "medication_not_found" | null
>;

export type SearchMedications = (
  query: string
) => Promise<MedicationSearchResult[] | null>;
