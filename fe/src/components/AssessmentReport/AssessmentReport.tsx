import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import EvidenceLinks from "../EvidenceLinks/EvidenceLinks";
import Icon from "../Icon/Icon";
import StatusBadge from "../StatusBadge/StatusBadge";
import IngredientTotals from "./IngredientTotals";
import { decisionStatusLabels } from "../../features/assessment/types";
import type {
  AssessmentResult,
  DecisionStatus,
} from "../../features/assessment/types";

type AssessmentReportProps = {
  result: AssessmentResult;
  title: string;
  /** 제목 아래에 덧붙이는 설명(예: 조회 기록 스냅샷 안내) */
  description?: ReactNode;
  /** 결과 아래의 동작 버튼 */
  actions?: ReactNode;
};

const statusOrder: DecisionStatus[] = [
  "PROHIBITED",
  "APPROVAL_REQUIRED",
  "UNKNOWN",
  "NO_RESTRICTION_FOUND",
];

function statusLabel(result: AssessmentResult, status: DecisionStatus) {
  return (
    result.medications.find((medication) => medication.status === status)
      ?.displayLabel ?? decisionStatusLabels[status]
  );
}

function AssessmentReport({
  result,
  title,
  description,
  actions,
}: AssessmentReportProps) {
  const titleId = useId();
  const sourcesId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);

  // 결과가 나타나면 화면 낭독기와 키보드 사용자가 결과부터 읽도록 제목으로 초점을 옮긴다.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <section aria-labelledby={titleId} className="grid gap-6">
      <header>
        <h2
          id={titleId}
          ref={headingRef}
          tabIndex={-1}
          className="m-0 text-2xl/normal font-bold outline-none"
        >
          {title}
        </h2>
        {description}
        <p className="m-0 mt-1 text-sm/normal text-muted">
          검토일 {result.reviewedOn} · 정책 버전 {result.policyVersion} · 품목
          데이터 {result.medicationDataVersion}
        </p>
      </header>

      <ul
        aria-label="판정 상태별 개수"
        className="m-0 grid list-none grid-cols-4 gap-2 p-0 mobile:grid-cols-2"
      >
        {statusOrder.map((status) => (
          <li
            key={status}
            className="flex items-center justify-between gap-2 rounded-2xl border border-solid border-border px-3 py-2.5"
          >
            <StatusBadge status={status} label={statusLabel(result, status)} />
            <span className="sr-only"> </span>
            <strong className="text-lg/normal">{result.counts[status]}</strong>
          </li>
        ))}
      </ul>

      <ul className="m-0 grid list-none gap-3 p-0">
        {result.medications.map((medication) => (
          <li
            key={medication.medicationId}
            className="flex gap-3 rounded-[17px] border border-solid border-border bg-white px-4 py-4 mobile:p-3"
          >
            {medication.imageUrl ? (
              <img
                className="size-12 shrink-0 rounded-[13px] border border-solid border-border object-cover"
                src={medication.imageUrl}
                alt={`${medication.productName} 제품 사진`}
              />
            ) : (
              <span
                className="grid size-12 shrink-0 place-items-center rounded-[13px] border border-solid border-border bg-soft"
                role="img"
                aria-label="제품 사진 없음"
              >
                <Icon name="pill" size={26} />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="m-0 text-base/normal font-semibold">
                  {medication.productName}
                </h3>
                <StatusBadge
                  status={medication.status}
                  label={medication.displayLabel}
                />
              </div>
              <p className="m-0 mt-2 text-sm/[1.7] text-secondary">
                {medication.reason}
              </p>
              <p className="m-0 mt-1 text-sm/[1.7] text-ink">
                <strong className="font-semibold">다음 행동</strong>{" "}
                {medication.nextAction}
              </p>
              <EvidenceLinks
                evidence={medication.rules.flatMap(({ evidence }) => evidence)}
              />
            </div>
          </li>
        ))}
      </ul>

      <IngredientTotals result={result} />

      {result.referenceSources.length > 0 && (
        <section aria-labelledby={sourcesId}>
          <h3 id={sourcesId} className="m-0 text-sm/normal font-bold">
            참고 자료
          </h3>
          <EvidenceLinks evidence={result.referenceSources} />
        </section>
      )}

      <p
        className="m-0 rounded-2xl bg-soft px-4 py-3 text-sm/[1.7] text-secondary"
        role="note"
      >
        {result.disclaimer}
      </p>

      {actions}
    </section>
  );
}

export default AssessmentReport;
