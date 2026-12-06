export type PolicyReleaseStatus =
  | { status: "ready"; releaseId: string; policyCommitSha: string }
  | { status: "not_configured" | "mismatch" | "unavailable" };

export type CheckPolicyRelease = () => Promise<PolicyReleaseStatus>;

// 확정된 결과(ready·mismatch·not_configured)만 프로세스 수명 동안 고정한다.
// 조회 불가(unavailable)와 확인 중 발생한 오류는 고정하지 않고 다음 요청에서
// 다시 확인하며, 진행 중인 확인은 동시에 들어온 요청이 함께 기다린다.
export function pinPolicyRelease(
  check: CheckPolicyRelease
): CheckPolicyRelease {
  let pending: Promise<PolicyReleaseStatus> | undefined;
  return () => {
    pending ??= check()
      .catch((): PolicyReleaseStatus => ({ status: "unavailable" }))
      .then((status) => {
        if (status.status === "unavailable") pending = undefined;
        return status;
      });
    return pending;
  };
}
