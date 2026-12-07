import type { AssessmentScope } from "../entity/assessment-result.js";

/**
 * 적용 범위 문구에 쓰는 목적지 이름. 판정 범위를 조사한 목적지만 적고, 나머지는 "목적지"로 쓴다.
 * 일본 범위는 docs/research/japan-demo-policy-evidence.md의 시연 범위를 따른다.
 */
const destinationNames: Record<string, string> = { JP: "일본" };

/**
 * 판정 목적지의 적용 범위(#256). 판정 엔진은 여행자가 본인이 쓸 약을 직접 휴대해 입국하는
 * 경우만 계산하므로 범위는 모든 목적지에 같고 목적지 이름만 다르다.
 * 목적지마다 범위가 달라지면 정책 원본(release.json)으로 옮긴다.
 */
export function assessmentScope(destination: string): AssessmentScope {
  const country = destinationNames[destination] ?? "목적지";
  return {
    included: ["본인이 쓸 약", "본인이 직접 휴대", `${country} 입국 시점`],
    excluded: `국제우편 발송, 다른 사람의 약 대리 운반, 판매·양도, 주사제에는 이 판정을 적용할 수 없습니다. 이런 방식이라면 이 결과 대신 ${country} 당국의 공식 안내를 확인하세요.`,
  };
}
