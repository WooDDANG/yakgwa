// API 연동 전 여권 화면의 배치와 문구를 확인하는 예시 자료다.
export const favoriteRoutes = [
  {
    label: "출발지",
    code: "KOR",
    country: "대한민국",
    count: 2,
    others: [{ code: "JPN", country: "일본" }],
  },
  {
    label: "도착지",
    code: "JPN",
    country: "일본",
    count: 5,
    others: [
      { code: "KOR", country: "대한민국" },
      { code: "CHN", country: "중국" },
    ],
  },
];

export type CabinetMedication = {
  id: string;
  name: string;
  detail: string;
  warning: boolean;
};

export const cabinetMedications: CabinetMedication[] = [
  {
    id: "sample-a",
    name: "예시 의약품 A 500mg",
    detail: "1일 3회 1정",
    warning: false,
  },
  {
    id: "sample-b",
    name: "예시 의약품 B 200mg",
    detail: "서류 필요",
    warning: true,
  },
  {
    id: "sample-d",
    name: "예시 의약품 D 10mg",
    detail: "1일 1회 1정",
    warning: false,
  },
];
