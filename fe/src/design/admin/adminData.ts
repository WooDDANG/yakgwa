export type PolicyStatus =
  "review" | "applied" | "unchanged" | "approved" | "rejected";
export type QueryStatus = "allowed" | "caution" | "prohibited";
export type Period = "today" | "week" | "month";
export type PolicyRecord = {
  id: string;
  timestamp: string;
  source: string;
  medication: string;
  country: string;
  change: string;
  confidence: number;
  status: PolicyStatus;
  approvable: boolean;
  /** 실제 유지보수 실행에서 만든 행이면 true. 신뢰도·의약품명은 없다. */
  real?: true;
};
export type QueryRecord = {
  id: string;
  timestamp: string;
  medication: string;
  route: string;
  confidence: number;
  status: QueryStatus;
};
export const policyLabels: Record<PolicyStatus, string> = {
  review: "검토 필요",
  applied: "자동 반영",
  unchanged: "변경 없음",
  approved: "승인 완료",
  rejected: "거절 완료",
};
export const queryLabels: Record<QueryStatus, string> = {
  allowed: "반입 가능",
  caution: "확인 필요",
  prohibited: "반입 금지",
};
export const dailyViews = [
  9200, 12900, 15100, 10300, 13800, 11600, 8300, 13200, 19500, 13600, 16570,
  18420,
];
export const dailyLabels = [
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "11",
  "12",
  "13",
  "14",
];
export const systemMetrics = {
  response: [153, 171, 160, 265, 165, 178, 182],
  confidence: [90, 94, 98, 90, 98, 52, 87],
  errors: [8, 3, 4, 6, 2, 5, 5],
  errorCount: 33,
  errorRate: 0.18,
  successRate: 99.82,
  meanConfidence: 87,
};
export const sources = [
  {
    id: "mfds",
    name: "한국 식약처",
    short: "MFDS",
    percent: 98,
    status: "정상 완료",
    count: "4,820건",
    detail: "최근 수집: 12분 전",
    tone: "navy",
  },
  {
    id: "mhlw",
    name: "일본 후생노동성",
    short: "MHLW",
    percent: 78,
    status: "동기화 중",
    count: "수집 중",
    detail: "진행: 1,108 / 1,420",
    tone: "blue",
  },
  {
    id: "cbp",
    name: "미국 관세청",
    short: "CBP",
    percent: 95,
    status: "정상 완료",
    count: "2,310건",
    detail: "최근 수집: 1시간 전",
    tone: "navy",
  },
  {
    id: "tga",
    name: "호주 TGA",
    short: "TGA",
    percent: 61,
    status: "응답 지연",
    count: "재시도",
    detail: "타임아웃 2회",
    tone: "coral",
  },
] as const;

const policySeeds = [
  {
    source: "일본 MHLW",
    medication: "알릴이소프로필아세틸우레아",
    country: "JPN",
    change: "반입 주의 → 1개월분 초과 시 신고 필요",
    confidence: 71,
    status: "review",
    approvable: false,
  },
  {
    source: "호주 TGA",
    medication: "코데인 인산염 20mg",
    country: "AUS",
    change: "처방전 면책 조항 문구 최신화",
    confidence: 89,
    status: "applied",
    approvable: false,
  },
  {
    source: "미국 CBP",
    medication: "슈도에페드린 복합제",
    country: "USA",
    change: "영문 처방전 소지 안내 문구 추가",
    confidence: 96,
    status: "unchanged",
    approvable: false,
  },
  {
    source: "태국 FDA",
    medication: "트라마돌 함유 진통제",
    country: "THA",
    change: "사전 반입 허가 신청 링크 갱신",
    confidence: 94,
    status: "unchanged",
    approvable: false,
  },
  {
    source: "한국 식약처",
    medication: "졸피뎀 타르타르산염",
    country: "KOR",
    change: "향정신성의약품 자가치료 확인서 안내",
    confidence: 82,
    status: "applied",
    approvable: false,
  },
] satisfies Omit<PolicyRecord, "id" | "timestamp">[];

const policyDayCounts = [83, 70, 65, 60, 55, 50, 45, 80, 75, 60, 50, 45, 35];
function recordDay(index: number) {
  let boundary = 0;
  const dayIndex = policyDayCounts.findIndex((count) => {
    boundary += count;
    return index < boundary;
  });
  return String(14 - dayIndex).padStart(2, "0");
}
const reviewIndexes = new Set([0, 5, 94, 175, 260, 390]);
const appliedIndexes = new Set([1, 4, 100, 180, 265, 310, 420, 500]);
export const policyRecords: PolicyRecord[] = Array.from(
  { length: 773 },
  (_, index) => {
    const seed = policySeeds[index % policySeeds.length]!;
    const status: PolicyStatus = reviewIndexes.has(index)
      ? "review"
      : appliedIndexes.has(index)
        ? "applied"
        : "unchanged";
    return {
      ...seed,
      id: `policy-${index + 1}`,
      timestamp: `26.12.${recordDay(index)} ${index % 2 === 0 ? "14:22" : "10:45"}`,
      status,
      confidence:
        status === "review" ? 71 + (index % 8) : Math.max(82, seed.confidence),
      approvable: status === "review" && index !== 0,
    };
  }
);
const queryMedications = [
  "이브 A정 (EVE A)",
  "타이레놀정 500mg",
  "게보린정",
  "알레그라정 180mg",
  "코데인 함유 감기약",
];
export const queryRecords: QueryRecord[] = Array.from(
  { length: 773 },
  (_, index) => {
    const status: QueryStatus =
      index === 0 || index >= 689
        ? "prohibited"
        : index === 1 || index === 4 || index >= 498
          ? "caution"
          : "allowed";
    return {
      id: `query-${index + 1}`,
      timestamp: `26.12.${recordDay(index)} ${index % 2 ? "13:50" : "14:22"}`,
      medication: queryMedications[index % queryMedications.length]!,
      route: index % 3 ? "KOR → JPN" : "JPN → KOR",
      confidence: status === "prohibited" ? 71 : status === "caution" ? 82 : 96,
      status,
    };
  }
);
export const weeklyPolicyCounts = Array.from({ length: 7 }, (_, index) => {
  const date = String(index + 8).padStart(2, "0");
  const records = policyRecords.filter((record) =>
    record.timestamp.startsWith(`26.12.${date}`)
  );
  return {
    day: index === 6 ? "오늘" : `12/${index + 8}`,
    applied: records.filter((record) => record.status === "applied").length,
    review: records.filter((record) => record.status === "review").length,
    unchanged: records.filter((record) => record.status === "unchanged").length,
  };
});
export const reviewReasons = [
  { label: "복합성분 함량 기준 모호", percent: 48 },
  { label: "수량 · 복용 일수 제한 해석", percent: 31 },
  { label: "영문 처방전 면책 문구 개정", percent: 21 },
  { label: "사이트 접속 오류", percent: 17 },
  { label: "AI 실행 오류", percent: 9 },
];
export const periodTotals: Record<Period, number> = {
  today: dailyViews.at(-1)!,
  week: dailyViews.slice(-7).reduce((sum, value) => sum + value, 0),
  month: [12400, 14300, ...dailyViews].reduce((sum, value) => sum + value, 0),
};
