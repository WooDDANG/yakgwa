import { useId } from "react";
import StatusBadge from "../StatusBadge/StatusBadge";
import type { DisplayedAssessment } from "../../features/assessment/types";

function formatAmount(amount: string, unit: string | null) {
  return unit ? `${amount} ${unit}` : amount;
}

// 같은 WHO INN 성분의 합계와 품목별 기여량, 그 성분에 걸린 기준 판정.
function IngredientTotals({ result }: { result: DisplayedAssessment }) {
  const titleId = useId();
  if (result.ingredientTotals.length === 0) return null;

  const productName = (medicationId: string) =>
    result.medications.find(
      (medication) => medication.medicationId === medicationId
    )?.productName ?? medicationId;

  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className="m-0 mb-2 text-base/normal font-bold">
        성분별 합계
      </h3>
      <ul className="m-0 grid list-none gap-3 p-0">
        {result.ingredientTotals.map((total) => (
          <li
            key={total.whoInn}
            aria-label={total.whoInn}
            className="rounded-[17px] border border-solid border-border px-4 py-3"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <strong className="text-sm/normal">{total.whoInn}</strong>
              <span className="text-sm/normal font-semibold">
                {total.amount === null
                  ? "총량 확정 불가"
                  : `총량 ${formatAmount(total.amount, total.unit)}`}
              </span>
            </div>
            {/* 함량·환산 근거가 없는 품목이 있으면 확인된 품목만 더한 소계를 따로 보여 준다. */}
            {total.amount === null && total.knownSubtotal !== null && (
              <p className="m-0 mt-1 text-xs/normal text-muted">
                확인된 소계 {formatAmount(total.knownSubtotal, total.unit)}
              </p>
            )}
            <ul className="m-0 mt-2 grid list-none gap-0.5 p-0 text-xs/normal text-secondary">
              {total.contributions.map((contribution) => (
                <li key={contribution.medicationId}>
                  {productName(contribution.medicationId)}{" "}
                  {contribution.amount === null
                    ? "함량 확인 불가"
                    : formatAmount(contribution.amount, contribution.unit)}
                </li>
              ))}
            </ul>
            {result.ingredientDecisions
              .filter(({ whoInn }) => whoInn === total.whoInn)
              .map((decision) => (
                <div
                  key={decision.ruleId}
                  className="mt-2 flex flex-wrap items-center gap-2 text-xs/normal text-secondary"
                >
                  <StatusBadge
                    status={decision.status}
                    label={decision.displayLabel}
                  />
                  기준 {formatAmount(decision.maximum, decision.unit)}
                </div>
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default IngredientTotals;
