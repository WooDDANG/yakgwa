// 판정 상태 코드(DecisionStatus). 의미와 표시 라벨은 GLOSSARY.md를 따른다.
export type DecisionStatus =
  "PROHIBITED" | "UNKNOWN" | "APPROVAL_REQUIRED" | "NO_RESTRICTION_FOUND";

// 판정 근거로 쓴 공식 출처의 위치
export type Evidence = {
  url: string;
  locator: string;
  authority?: string;
  checkedOn?: string;
};
