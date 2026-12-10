import { countryOf } from "../model/fixtures";
import type { DemoTrip } from "../model/types";
import TicketSurface from "./TicketSurface";
import { validTravel } from "./validation";
import { travelSummaryOf } from "../model/tripSummary";

type FooterContentProps = {
  trip: DemoTrip;
  ready: boolean;
  onLookup: () => void;
  loading: boolean;
};

function FooterContent({ trip, ready, loading, onLookup }: FooterContentProps) {
  const country = countryOf(trip.destination);
  const origin = countryOf(trip.origin);
  const travelSummary =
    trip.mode === "simple" || validTravel(trip) ? travelSummaryOf(trip) : "";
  return (
    <>
      <TicketSurface part="footer" patterned={loading} />
      <div className="flex items-center justify-between gap-4 mobile:flex-col mobile:items-stretch">
        <div className="min-w-0">
          <p className="m-0 text-[10px] tracking-widest text-pass-blue">
            {ready
              ? "READY TO CHECK · YAKGWA PASS"
              : country
                ? "CURRENT ROUTE"
                : "STATUS"}
          </p>
          <p className="m-0 mt-1.5 text-sm font-medium leading-relaxed mobile:text-xs">
            {ready
              ? `총 ${trip.items.length}종 의약품 · ${country?.name ?? ""} 반입 기준 조회`
              : country
                ? `${origin?.code3 ?? "---"} → ${country.code3}${travelSummary ? " · " + travelSummary : ""}`
                : "여정과 약을 입력해 주세요"}
          </p>
        </div>
        <button
          type="button"
          disabled={!ready || loading}
          onClick={onLookup}
          className={`flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full border-0 bg-pass-coral px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-pass-coral/90 disabled:cursor-not-allowed disabled:bg-white/15 disabled:text-white/45 ${loading ? "!bg-pass-loading-button !text-pass-loading-button-text" : ""}`}
        >
          티켓 뜯고 조회하기
          <span aria-hidden="true">→</span>
        </button>
      </div>
    </>
  );
}

export default function TicketFooter({
  trip,
  ready,
  loading,
  onLookup,
}: FooterContentProps) {
  return (
    <div className="pass-ticket-stub-slot relative">
      <div
        aria-hidden="true"
        className="pass-ticket-retained-edge pointer-events-none absolute inset-x-0 top-0 z-0 h-5"
      >
        <TicketSurface part="edge" patterned={loading} />
      </div>
      <footer className="pass-ticket-stub relative isolate z-[1] box-border rounded-b-[25px] px-8 pb-6 pt-7 text-white mobile:px-5">
        <FooterContent
          trip={trip}
          ready={ready}
          loading={loading}
          onLookup={onLookup}
        />
      </footer>
      <div
        aria-hidden="true"
        className="pass-ticket-perforation pointer-events-none absolute top-3 right-5 left-5 z-30 h-px border-0 border-t border-dashed border-white/40"
      />
    </div>
  );
}
