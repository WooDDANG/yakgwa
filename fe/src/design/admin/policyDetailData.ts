import type { PolicyRecord } from "./adminData";

export function policyDetailData(record: PolicyRecord) {
  const japan = record.country === "JPN";
  const sourceKeys: Record<string, string> = {
    JPN: "mhlw-personal-import",
    AUS: "tga-personal-import",
    USA: "cbp-travel-medicine",
    THA: "fda-traveler-permit",
    KOR: "mfds-personal-use",
  };
  const sourceKey = sourceKeys[record.country] ?? "demo-policy-source";
  return {
    sourceKey,
    title: japan
      ? "기타 의약품 · 의약외품 반입 수량 2개월분에서 1개월분으로 축소"
      : record.change,
    ruleKey: japan
      ? "jp-days-supply-other"
      : `${record.country.toLowerCase()}-medicine-guidance`,
    before: japan
      ? "Other Drugs, Quasi drugs : Up to 2 month supply"
      : "이전 안내 문구 (디자인 예시)",
    after: japan
      ? "Other Drugs, Quasi drugs : Up to 1 month supply"
      : `${record.change} (디자인 예시)`,
    beforeValue: japan ? "60" : "이전 안내",
    afterValue: japan ? "30" : "갱신된 안내",
    description: japan
      ? "기타 의약품, 의약외품의 반입 허용 수량이 2개월분(60일)에서 1개월분(30일)로 단축되었습니다."
      : record.change,
    conclusion: japan ? "기타 의약품, 의약외품: 1개월분 이하" : record.change,
    kind: japan
      ? "용법 · 용량 기준 기간 상한 (V5_usage_period_cap) · AI 선택"
      : "의약품 반입 안내 문구 · AI 선택",
    date: `2026. ${record.timestamp.slice(3, 5)}. ${record.timestamp.slice(6, 8)}.`,
  };
}
