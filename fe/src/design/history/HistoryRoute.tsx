import RoutePillRow, { type RoutePillTone } from "../components/RoutePillRow";
import { countryOf } from "../model/catalog";
import type { DemoTrip } from "../model/types";

export default function HistoryRoute({
  trip,
  medicationCount = trip.items.length,
  pillTones,
}: {
  trip: DemoTrip;
  medicationCount?: number;
  pillTones?: RoutePillTone[];
}) {
  const origin = countryOf(trip.origin);
  const destination = countryOf(trip.destination);
  return (
    <div
      aria-label={`${origin?.name ?? trip.origin}에서 ${destination?.name ?? trip.destination}`}
      className="grid grid-cols-[1fr_78px_1fr] items-center text-pass-title"
    >
      <div className="min-w-0">
        <p className="m-0 font-pass-label text-[10px]/4 font-semibold tracking-[1px] text-pass-light-sky">
          FROM
        </p>
        <p className="m-0 mt-0.5 font-pass-label text-[32px]/[1.3] font-bold tracking-[0.5px]">
          {origin?.code3 ?? trip.origin}
        </p>
        <p className="m-0 mt-0.5 text-[11px]/4">
          {origin?.name ?? trip.origin}
        </p>
      </div>
      <div
        aria-hidden="true"
        className="flex w-full flex-col items-center justify-between self-stretch pt-[24px]"
      >
        <img
          src={`${import.meta.env.BASE_URL}images/design/route-airplane.svg`}
          width="78"
          height="23"
          alt=""
          className="block h-auto w-full"
        />
        <RoutePillRow
          count={medicationCount}
          baseSize={16}
          containerWidth={78}
          tones={pillTones}
        />
      </div>
      <div className="min-w-0 text-right">
        <p className="m-0 font-pass-label text-[10px]/4 font-semibold tracking-[1px] text-pass-light-sky">
          TO
        </p>
        <p className="m-0 mt-0.5 font-pass-label text-[32px]/[1.3] font-bold tracking-[0.5px]">
          {destination?.code3 ?? trip.destination}
        </p>
        <p className="m-0 mt-0.5 text-[11px]/4">
          {destination?.name ?? trip.destination}
        </p>
      </div>
    </div>
  );
}
