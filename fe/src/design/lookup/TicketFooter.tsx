import DemoIcon from "../components/DemoIcon";
import { countryOf } from "../model/fixtures";
import type { DemoTrip } from "../model/types";
import TicketSurface from "./TicketSurface";

type FooterContentProps = {
  trip: DemoTrip;
  ready: boolean;
  onLookup?: () => void;
};

function FooterContent({ trip, ready, onLookup }: FooterContentProps) {
  const country = countryOf(trip.destination);
  const origin = countryOf(trip.origin);
  return (
    <>
      <TicketSurface part="footer" />
      <div
        aria-hidden="true"
        className="pass-ticket-perforation absolute top-2.5 right-5 left-5 border-0 border-t border-dashed border-white/40"
      />
      <div className="flex items-center justify-between gap-4 mobile:flex-col mobile:items-stretch">
        <div className="min-w-0">
          <p className="m-0 text-[10px] tracking-widest text-pass-blue">
            {ready
              ? "READY TO CHECK · YAKGWA PASS"
              : country
                ? "CURRENT ROUTE"
                : "STATUS"}
          </p>
          <p className="m-0 mt-1.5 text-xs font-semibold leading-relaxed">
            {ready
              ? `총 ${trip.items.length}종 의약품 · ${country?.name ?? ""} 반입 기준 조회`
              : country
                ? `${origin?.code3 ?? "---"} → ${country.code3} · ${trip.purpose} ${trip.stayDays || "—"}일`
                : "여정과 약을 입력해 주세요"}
          </p>
        </div>
        <button
          type="button"
          disabled={!ready}
          tabIndex={onLookup ? undefined : -1}
          onClick={onLookup}
          className="flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full border-0 bg-pass-coral px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-pass-coral/90 disabled:cursor-not-allowed disabled:bg-white/15 disabled:text-white/45"
        >
          {ready ? "티켓 뜯고 조회하기" : "조회하기"}
          {ready && <DemoIcon name="arrow" size={12} />}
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
}: FooterContentProps & { loading: boolean }) {
  const surfaceClassName =
    "isolate rounded-b-[25px] px-8 pb-6 pt-7 text-white mobile:px-5";
  return (
    <div className="relative">
      <footer className={`pass-ticket-stub-fixed relative ${surfaceClassName}`}>
        <FooterContent trip={trip} ready={ready} onLookup={onLookup} />
      </footer>
      {loading && (
        <div
          aria-hidden="true"
          inert
          className={`pass-ticket-stub-peeling pointer-events-none absolute inset-x-0 top-0 z-20 ${surfaceClassName}`}
        >
          <FooterContent trip={trip} ready={ready} />
        </div>
      )}
    </div>
  );
}
