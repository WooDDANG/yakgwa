import DesignModal from "../components/DesignModal";
import { countryOf } from "../model/fixtures";
import type { DemoMedication, DemoTrip, TripMedication } from "../model/types";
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
      className={`grid grid-cols-[25%_minmax(0,1fr)] border-0 border-b border-solid border-[#dcdee2] mobile:grid-cols-1 ${tone === "prohibited" ? "bg-[#fff2ee]" : "bg-[#eef5fc]"}`}
    >
      <h3
        className={`m-0 flex items-center justify-center px-3 py-4 text-[11px]/5 font-bold tracking-[0.5px] mobile:justify-start mobile:py-2 mobile:text-sm ${tone === "prohibited" ? "text-pass-deep-coral" : "text-[#2e5388]"}`}
      >
        {label}
      </h3>
      <div className="min-w-0 border-0 border-l border-solid border-[#dcdee2] mobile:border-l-0">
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
  onClose,
}: {
  medication: DemoMedication;
  item: TripMedication;
  trip: DemoTrip;
  onClose: () => void;
}) {
  const details = resultDetailsOf(medication);
  const fields = [
    ["출발지", countryOf(trip.origin)?.name ?? "미입력"],
    ["도착지", countryOf(trip.destination)?.name ?? "미입력"],
    ["소지량", item.quantity ? item.quantity + medication.unit : "미입력"],
    ["1일 복용량", details.dailyDose],
  ];

  return (
    <DesignModal
      title="판정 상세 결과"
      appearance="result"
      wide
      onClose={onClose}
      footer={(close) => <ResultDialogFooter onClose={close} />}
    >
      <div className="overflow-hidden rounded-2xl border border-solid border-[#dcdee2] bg-white">
        <p className="m-0 flex min-h-12 items-center gap-2 border-0 border-b border-solid border-[#dcdee2] px-4 py-3 text-xs/5 font-bold mobile:flex-col mobile:items-start mobile:gap-0 mobile:text-sm">
          <span className="shrink-0 text-[11px] tracking-[0.5px] text-[#2e5388]">
            품목명
          </span>
          <span className="min-w-0 break-keep [overflow-wrap:anywhere]">
            {medication.name}
          </span>
        </p>
        <dl className="m-0 grid grid-cols-4 border-0 border-b border-solid border-[#dcdee2] bg-[#eeeff1] mobile:grid-cols-2">
          {fields.map(([label, value]) => (
            <div
              key={label}
              className="flex min-h-12 flex-wrap items-center gap-x-1 gap-y-1 border-0 border-r border-solid border-[#dcdee2] px-3 py-3 last:border-r-0 mobile:flex-col mobile:items-start mobile:border-b mobile:px-3 mobile:[&:nth-child(even)]:border-r-0 mobile:[&:nth-last-child(-n+2)]:border-b-0"
            >
              <dt className="text-[11px]/5 font-bold tracking-[0.5px] text-[#2e5388] mobile:text-xs">
                {label}
              </dt>
              <dd className="m-0 text-xs/5 mobile:text-sm">{value}</dd>
            </div>
          ))}
        </dl>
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
        <section
          aria-label="행동 추천"
          className="grid grid-cols-[25%_minmax(0,1fr)] mobile:grid-cols-1"
        >
          <h3 className="m-0 flex items-center justify-center px-3 py-4 text-[11px]/5 font-bold tracking-[0.5px] mobile:justify-start mobile:py-2 mobile:text-sm">
            행동 추천
          </h3>
          <dl className="m-0 min-w-0 border-0 border-l border-solid border-[#dcdee2] mobile:border-l-0">
            {details.actions.map((action) => (
              <div
                key={action.title}
                className="grid min-h-12 grid-cols-[98px_minmax(0,1fr)] border-0 border-b border-solid border-[#dcdee2] last:border-b-0 mobile:grid-cols-1"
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
        <div className="flex flex-wrap justify-end gap-x-5 gap-y-1 border-0 border-t border-solid border-[#dcdee2] px-4 py-3 text-[9px]/4 text-pass-slate mobile:text-[10px]">
          <span>정책 버전 {details.policyVersion}</span>
          <span>검토일 {details.reviewedAt}</span>
        </div>
      </div>
    </DesignModal>
  );
}
