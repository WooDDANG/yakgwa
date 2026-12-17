import RoutePillRow from "../components/RoutePillRow";
import { countryOf } from "../model/catalog";
import type { DemoTrip } from "../model/types";

export default function LookupRouteArtwork({
  trip,
  loading = false,
}: {
  trip: DemoTrip;
  loading?: boolean;
}) {
  const origin = countryOf(trip.origin);
  const destination = countryOf(trip.destination);

  return (
    <div
      className={`relative flex items-start justify-between gap-6 px-10 pt-7 pb-7 mobile:px-6 ${loading ? "box-border min-h-[164px] text-pass-route mobile:min-h-[154px]" : "min-h-[174px] text-pass-title mobile:min-h-[166px]"}`}
    >
      <div>
        <p className="m-0 font-pass-label text-[11px] font-bold tracking-[1.5px] text-pass-light-sky">
          FROM
        </p>
        <p className="m-0 mt-2 font-pass-label text-[48px]/[1.25] font-bold tracking-wide mobile:text-[36px]">
          {origin?.code3 ?? "---"}
        </p>
        <p className="m-0 mt-1 text-xs">{origin?.name ?? "---"}</p>
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-12 mx-auto flex w-[199px] flex-col items-center mobile:top-10 mobile:w-[120px]"
      >
        <img
          src="/images/design/route-airplane.svg"
          alt=""
          width={199}
          height={58}
          className="block h-auto w-full"
        />
        <RoutePillRow
          count={trip.items.length}
          baseSize={26}
          containerWidth={199}
          mobileBaseSize={22}
          mobileContainerWidth={120}
          className="mt-1 mobile:mt-2"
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
      </div>
    </div>
  );
}
