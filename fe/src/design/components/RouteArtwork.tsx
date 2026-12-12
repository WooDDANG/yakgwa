import type { DemoTrip } from "../model/types";
import { countryOf, endDateOf } from "../model/fixtures";
import NightScene from "./NightScene";

export default function RouteArtwork({
  trip,
  compact = false,
}: {
  trip: DemoTrip;
  compact?: boolean;
}) {
  const country = countryOf(trip.destination);
  const origin = countryOf(trip.origin);
  const end = trip.mode === "simple" ? "" : endDateOf(trip);
  return (
    <div
      className={`relative isolate overflow-hidden bg-linear-to-br from-pass-navy to-pass-night text-white ${compact ? "min-h-[150px] px-4 py-6" : "min-h-[134px] px-8 py-7 mobile:px-5"}`}
    >
      <NightScene />
      <div className="relative z-10 flex justify-between gap-6">
        <div>
          <p className="m-0 text-[11px] font-bold tracking-[1.5px] text-[#9bc6e8]">
            FROM
          </p>
          <p className="m-0 mt-1 text-2xl font-bold tracking-wide">
            {origin?.code3 ?? "---"}
          </p>
          <p className="m-0 text-[11px] text-white/80">
            {origin?.name ?? "출발지를 선택하세요"}
          </p>
          {trip.mode !== "simple" && trip.startDate && (
            <p className="m-0 mt-1 text-[10px] text-[#9bc6e8]">
              {trip.startDate.replaceAll("-", ".")} 입국 예정
            </p>
          )}
        </div>
        <div className="text-right">
          <p className="m-0 text-[11px] font-bold tracking-[1.5px] text-[#9bc6e8]">
            TO
          </p>
          <p className="m-0 mt-1 text-2xl font-bold tracking-wide">
            {country?.code3 ?? "---"}
          </p>
          <p className="m-0 text-[11px] text-white/80">
            {country
              ? `${country.name} (${country.city})`
              : "여행지를 선택하세요"}
          </p>
          {country && end && (
            <p className="m-0 mt-1 text-[10px] text-[#9bc6e8]">
              {end.replaceAll("-", ".")} 출국 예정
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
