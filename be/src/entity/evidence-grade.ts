/**
 * 규정 근거의 등급. 앞쪽일수록 법적 효력이 높다.
 * 법률 > 정령 > 성령 > 告示·통지 > 안내문 > 참고(#450).
 */
export const evidenceGrades = [
  "LAW",
  "CABINET_ORDER",
  "MINISTERIAL_ORDINANCE",
  "NOTICE",
  "GUIDANCE",
  "REFERENCE",
] as const;
export type EvidenceGrade = (typeof evidenceGrades)[number];

/** 원문 인용문을 비교할 때 쓰는 정규화: NFKC로 바꾸고 모든 공백을 지운다. */
export function normalizeQuote(text: string) {
  return text.normalize("NFKC").replace(/\s+/gu, "");
}
