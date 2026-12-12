import { countryOf, endDateOf } from "../model/fixtures";
import type { DemoTrip } from "../model/types";
import { validTravel } from "./validation";

export default function LookupRouteArtwork({
  trip,
  loading = false,
}: {
  trip: DemoTrip;
  loading?: boolean;
}) {
  const origin = countryOf(trip.origin);
  const destination = countryOf(trip.destination);
  const showDates = Boolean(
    origin && destination && trip.mode === "detailed" && validTravel(trip)
  );
  const endDate = showDates ? endDateOf(trip) : "";

  return (
    <div
      className={`relative flex items-start justify-between gap-6 px-10 pt-7 pb-7 mobile:px-6 ${loading ? "box-border min-h-[164px] text-[#2d5184] mobile:min-h-[154px]" : "min-h-[174px] text-pass-midnight mobile:min-h-[166px]"}`}
    >
      <div>
        <p className="m-0 font-pass-label text-[11px] font-bold tracking-[1.5px] text-pass-light-sky">
          FROM
        </p>
        <p className="m-0 mt-2 font-pass-label text-[48px]/[1.25] font-bold tracking-wide mobile:text-[36px]">
          {origin?.code3 ?? "---"}
        </p>
        <p className="m-0 mt-1 text-xs">{origin?.name ?? "---"}</p>
        <p
          hidden={loading}
          className="m-0 mt-1 font-pass-label text-[10px] text-pass-light-sky"
        >
          {showDates ? trip.startDate.replaceAll("-", ".") : "---"}
        </p>
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-12 mx-auto h-20 w-[200px] mobile:top-10 mobile:w-[120px]"
      >
        <span className="absolute inset-x-0 top-10 h-5 rounded-[50%] border-0 border-t-2 border-dotted border-pass-line" />
        <img
          src="/images/design/route-airplane.svg"
          alt=""
          className="absolute inset-x-0 -top-1 mx-auto size-16 mobile:size-12"
        />
      </div>
      <div className="text-right">
        <p className="m-0 font-pass-label text-[11px] font-bold tracking-[1.5px] text-pass-light-sky">
          TO
        </p>
        <p className="m-0 mt-2 font-pass-label text-[48px]/[1.25] font-bold tracking-wide mobile:text-[36px]">
          {destination?.code3 ?? "---"}
        </p>
        <p className="m-0 mt-1 text-xs">{destination?.name ?? "---"}</p>
        <p
          hidden={loading}
          className="m-0 mt-1 font-pass-label text-[10px] text-pass-light-sky"
        >
          {endDate ? endDate.replaceAll("-", ".") : "---"}
        </p>
      </div>
    </div>
  );
}
