import type { DemoMedication } from "../model/types";

export type ResultEvidence = {
  title: string;
  quote: string;
  url?: string;
};
export type ResultReason = {
  id: string;
  title: string;
  description: string;
  evidence: ResultEvidence[];
};
export type ResultDetails = {
  classification: string;
  form: string;
  manufacturer: string;
  ingredients: { name: string; amount: string }[];
  dailyDose: string;
  documents: string;
  prohibitedReasons: ResultReason[];
  reviewReasons: ResultReason[];
  actions: { title: string; description: string }[];
  policyVersion: string;
  reviewedAt: string;
};

function exampleReason(
  id: string,
  title: string,
  description: string
): ResultReason {
  return {
    id,
    title,
    description,
    evidence: [
      {
        title: "디자인 예시 자료 · " + title + " p.1",
        quote:
          "화면 동작 확인용 예시입니다. 실제 규정·수량 기준·공식 출처는 연결되지 않았습니다.",
      },
    ],
  };
}

// 화면용 예시 정보다. 여행 입력이나 실제 의약품 판정으로 취급하지 않는다.
export function resultDetailsOf(medication: DemoMedication): ResultDetails {
  const prohibited = medication.status === "PROHIBITED";
  const review = medication.status === "APPROVAL_REQUIRED";
  const unknown = medication.status === "UNKNOWN";
  const amount =
    medication.name.match(/\d+(?:\.\d+)?\s*mg/i)?.[0] ?? "함량 미제공";
  return {
    classification:
      prohibited || review ? "전문의약품 (예시)" : "일반의약품 (예시)",
    form: medication.unit === "캡슐" ? "캡슐제" : "정제",
    manufacturer: "약과 예시 제약사",
    ingredients: [{ name: medication.ingredient, amount }],
    dailyDose: prohibited ? "1정 (예시)" : "확인 불필요",
    documents: prohibited
      ? "보유 (예시)"
      : review
        ? "미보유 (예시)"
        : unknown
          ? "확인 필요"
          : "확인 불필요",
    prohibitedReasons: prohibited
      ? [
          exampleReason(
            "prohibited-ingredient",
            "금지 성분 포함",
            medication.reason
          ),
        ]
      : [],
    reviewReasons:
      prohibited || review
        ? [
            exampleReason(
              "ingredient-amount",
              "성분 총량 확인",
              "예시 성분의 휴대 총량과 사전 확인 절차를 확인하는 항목입니다."
            ),
            exampleReason(
              "supply-period",
              "복용 기간 확인",
              "체류 기간과 소지 수량에 따른 추가 확인 사항을 보여 주는 예시입니다."
            ),
          ]
        : unknown
          ? [
              exampleReason(
                "missing-information",
                "정보 추가 확인",
                medication.reason
              ),
            ]
          : [],
    actions: prohibited
      ? [
          { title: "대체 약품 확인", description: medication.nextAction },
          {
            title: "필요 서류 확인",
            description:
              "예시 약품의 사전 확인 절차와 준비할 서류를 확인하세요.",
          },
        ]
      : review
        ? [
            { title: "사전 절차 확인", description: medication.nextAction },
            {
              title: "관련 서류 준비",
              description:
                "필요한 서류와 제출 방법을 확인하는 예시 항목입니다.",
            },
          ]
        : [
            {
              title: unknown ? "추가 정보 확인" : "안내 확인",
              description: medication.nextAction,
            },
          ],
    policyVersion: "예시 2026-12-08",
    reviewedAt: "예시 2026-12-09",
  };
}
