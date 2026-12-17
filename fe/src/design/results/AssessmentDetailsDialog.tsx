import type { FollowUpQuestion } from "../../features/assessment/types";
import { travelSummaryOf } from "../model/tripSummary";
import FollowUpQuantityForm from "./FollowUpQuantityForm";
import DemoResultNotice from "./DemoResultNotice";
import DesignModal from "../components/DesignModal";
import { countryOf } from "../model/catalog";
import type {
  AssessmentMetadata,
  DemoMedication,
  DemoTrip,
  TripMedication,
} from "../model/types";
import EvidenceDisclosure from "./EvidenceDisclosure";
import { resultDetailsOf } from "./resultDetails";
import type { ResultReason } from "./resultDetails";
import ResultDialogFooter from "./ResultDialogFooter";

function ReasonGroup({
  label,
  reasons,
  tone,
}: {
  label: string;
  reasons: ResultReason[];
  tone: "prohibited" | "review";
}) {
  if (!reasons.length) return null;

  return (
    <section
      aria-label={label}
      className={`grid grid-cols-[25%_minmax(0,1fr)] border-0 border-b border-solid border-pass-details-line mobile:grid-cols-1 ${tone === "prohibited" ? "bg-pass-notice" : "bg-pass-review"}`}
    >
      <h3
        className={`m-0 flex items-center justify-center px-3 py-4 text-[11px]/5 font-bold tracking-[0.5px] mobile:justify-start mobile:py-2 mobile:text-sm ${tone === "prohibited" ? "text-pass-deep-coral" : "text-pass-label"}`}
      >
        {label}
      </h3>
      <div className="min-w-0 border-0 border-l border-solid border-pass-details-line mobile:border-l-0">
        {reasons.map((reason) => (
          <EvidenceDisclosure key={reason.id} reason={reason} tone={tone} />
        ))}
      </div>
    </section>
  );
}

export default function AssessmentDetailsDialog({
  medication,
  item,
  trip,
  metadata,
  question,
  onClose,
}: {
  medication: DemoMedication;
  item: TripMedication;
  trip: DemoTrip;
  metadata?: AssessmentMetadata;
  question: FollowUpQuestion | null;
  onClose: () => void;
}) {
  const details = resultDetailsOf(medication);
  const travelSummary = travelSummaryOf(trip);
  const fields = [
    ["출발지", countryOf(trip.origin)?.name ?? "미입력"],
    ["도착지", countryOf(trip.destination)?.name ?? "미입력"],
    ["소지량", item.quantity ? item.quantity + medication.unit : "미입력"],
    ["검색", "상세 검색"],
  ];

  return (
    <DesignModal
      title="판정 상세 결과"
      appearance="result"
      wide
      onClose={onClose}
      footer={(close) => <ResultDialogFooter onClose={close} />}
    >
      <div className="mobile:min-w-0 mobile:[overflow-wrap:anywhere]">
        <div className="overflow-hidden rounded-2xl border border-solid border-pass-details-line bg-pass-panel">
          <p className="m-0 flex min-h-12 items-center gap-2 border-0 border-b border-solid border-pass-details-line px-4 py-3 text-xs/5 font-bold mobile:flex-col mobile:items-start mobile:gap-0 mobile:text-sm">
            <span className="shrink-0 text-[11px] tracking-[0.5px] text-pass-label">
              품목명
            </span>
            <span className="min-w-0 break-keep [overflow-wrap:anywhere]">
              {medication.name}
            </span>
          </p>
          <dl className="m-0 grid grid-cols-4 border-0 border-b border-solid border-pass-details-line bg-pass-facts mobile:grid-cols-2">
            {fields.map(([label, value]) => (
              <div
                key={label}
                className="flex min-h-12 flex-wrap items-center gap-x-1 gap-y-1 border-0 border-r border-solid border-pass-details-line px-3 py-3 last:border-r-0 mobile:flex-col mobile:items-start mobile:border-b mobile:px-3 mobile:[&:nth-child(even)]:border-r-0 mobile:[&:nth-last-child(-n+2)]:border-b-0"
              >
                <dt className="text-[11px]/5 font-bold tracking-[0.5px] text-pass-label mobile:text-xs">
                  {label}
                </dt>
                <dd className="m-0 text-xs/5 mobile:text-sm">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="m-0 border-0 border-b border-solid border-pass-line px-4 py-3 text-xs/5">
            {travelSummary && <span className="block">{travelSummary}</span>}
            {medication.displayLabel} · {medication.reason}
          </p>
          <ReasonGroup
            label="반입 금지 사유"
            reasons={details.prohibitedReasons}
            tone="prohibited"
          />
          <ReasonGroup
            label="확인 필요 사유"
            reasons={details.reviewReasons}
            tone="review"
          />
          <ReasonGroup
            label="판정 사유"
            reasons={details.otherReasons}
            tone="review"
          />
          <section
            aria-label="행동 추천"
            className="grid grid-cols-[25%_minmax(0,1fr)] mobile:grid-cols-1"
          >
            <h3 className="m-0 flex items-center justify-center px-3 py-4 text-[11px]/5 font-bold tracking-[0.5px] mobile:justify-start mobile:py-2 mobile:text-sm">
              행동 추천
            </h3>
            <dl className="m-0 min-w-0 border-0 border-l border-solid border-pass-details-line mobile:border-l-0">
              {details.actions.map((action) => (
                <div
                  key={action.title}
                  className="grid min-h-12 grid-cols-[98px_minmax(0,1fr)] border-0 border-b border-solid border-pass-details-line last:border-b-0 mobile:grid-cols-1"
                >
                  <dt className="px-3 py-1 text-[11px]/5 font-medium mobile:pb-0 mobile:text-sm">
                    {action.title}
                  </dt>
                  <dd className="m-0 min-w-0 px-4 py-1 text-[11px]/5 break-keep [overflow-wrap:anywhere] mobile:px-3 mobile:text-sm">
                    {action.description}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
        {question && (
          <FollowUpQuantityForm question={question} onAnswered={onClose} />
        )}
        <div className="mt-4">
          <DemoResultNotice metadata={metadata} />
        </div>
      </div>
    </DesignModal>
  );
}
