/** 적재한 정책 버전. 커밋 SHA로 기대한 정책 원본인지 확인한다. */
export interface ActivePolicyRelease {
  id: string;
  policyCommitSha: string;
}
