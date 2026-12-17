import type { Evidence } from "../../features/assessment/types";
import type { DemoMedication } from "../model/types";
import { sourceDetailTitleByUrl } from "./sourceTitles";

export type ResultEvidence = {
  title: string;
  quote?: string;
  url?: string;
  checkedOn?: string;
  translation?: string;
};
export type ResultReason = {
  id: string;
  title: string;
  description: string;
  evidence: ResultEvidence[];
};
export type ResultDetails = {
  prohibitedReasons: ResultReason[];
  reviewReasons: ResultReason[];
  otherReasons: ResultReason[];
  actions: { title: string; description: string }[];
  documents: string;
};

export function resultEvidenceOf(evidence: Evidence[]): ResultEvidence[] {
  return evidence.map((source) => {
    const detail = sourceDetailTitleByUrl(source.url);
    return {
      title:
        [
          source.authority,
          detail,
          source.locator || source.quoteLocation?.locator,
        ]
          .filter(Boolean)
          .join(" · ") || "공식 근거",
      quote: source.quote,
      url: source.url,
      checkedOn: source.checkedOn,
      translation: source.translation,
    };
  });
}

/** 실제 판정 사유와 근거를 표시 그룹으로만 나누며 규칙이나 복용량을 만들어 내지 않는다. */
export function resultDetailsOf(medication: DemoMedication): ResultDetails {
  const rules = medication.rules ?? [];
  const reasons = rules.length
    ? rules.map((rule) => ({
        id: rule.id,
        status: rule.status ?? medication.status,
        title: rule.displayLabel || medication.displayLabel,
        description: rule.reason || medication.reason,
        evidence: resultEvidenceOf(rule.evidence),
      }))
    : [
        {
          id: medication.id,
          status: medication.status,
          title: medication.displayLabel,
          description: medication.reason,
          evidence: resultEvidenceOf(medication.evidence),
        },
      ];
  const procedures = medication.requiredProcedures ?? [];
  return {
    prohibitedReasons: reasons.filter(
      (reason) => reason.status === "PROHIBITED"
    ),
    reviewReasons: reasons.filter(
      (reason) =>
        reason.status === "APPROVAL_REQUIRED" || reason.status === "UNKNOWN"
    ),
    otherReasons: reasons.filter(
      (reason) => reason.status === "NO_RESTRICTION_FOUND"
    ),
    actions: [
      { title: "다음 행동", description: medication.nextAction },
      ...procedures.map((procedure, index) => ({
        title: "필요 절차 " + (index + 1),
        description: procedure.guidance,
      })),
    ],
    documents: procedures.length
      ? procedures.map((procedure) => procedure.guidance).join(" · ")
      : "판정 근거 확인",
  };
}
