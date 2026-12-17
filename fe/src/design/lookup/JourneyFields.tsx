import { useId } from "react";
import { endDateOf } from "../model/catalog";
import { useDemo } from "../model/useDemo";
import type { DemoTrip } from "../model/types";
import { validTravel } from "./validation";
import CountrySelect from "./CountrySelect";

export const fieldClassName =
  "min-h-[46px] w-full min-w-0 rounded-none border-0 bg-pass-bg px-4 py-2.5 text-sm text-pass-ink outline-none focus:border-pass-blue mobile:text-base";

type Props = { trip: DemoTrip; onChange: (change: Partial<DemoTrip>) => void };

export function DestinationFields({ trip, onChange }: Props) {
  const { countries } = useDemo();
  const origins = countries.status === "success" ? [countries.origin] : [];
  const destinations =
    countries.status === "success" ? countries.destinations : [];
  return (
    <div className="grid grid-cols-2 gap-3 compact:grid-cols-1">
      {(
        [
          {
            field: "origin",
            label: "출발 국가",
            placeholder: "출발 국가 선택",
          },
          {
            field: "destination",
            label: "도착 국가",
            placeholder: "도착 국가 선택",
          },
        ] as const
      ).map(({ field, label, placeholder }) => (
        <CountrySelect
          key={field}
          label={label}
          placeholder={placeholder}
          value={trip[field]}
          options={field === "destination" ? destinations : origins}
          onChange={(value) =>
            onChange(
              field === "origin"
                ? {
                    origin: value,
                    destination:
                      trip.destination === value ? "" : trip.destination,
                  }
                : { destination: value }
            )
          }
        />
      ))}
    </div>
  );
}

export function TravelFields({ trip, onChange }: Props) {
  const durationId = useId();
  const endDate = endDateOf(trip);
  const endLabel = (
    trip.startDate.slice(0, 4) === endDate.slice(0, 4)
      ? endDate.slice(5)
      : endDate
  ).replaceAll("-", ".");
  const period = validTravel(trip)
    ? `${trip.stayDays}일 (${trip.startDate.replaceAll("-", ".")} – ${endLabel})`
    : "—";
  return (
    <div className="grid gap-4">
      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="mb-2 text-xs font-medium text-pass-heading">
          방문 목적 (신분)
        </legend>
        <div className="grid grid-cols-4 gap-2 compact:grid-cols-2">
          {["관광", "출장", "유학", "거주"].map((purpose) => (
            <button
              type="button"
              key={purpose}
              aria-pressed={trip.purpose === purpose}
              onClick={() => onChange({ purpose })}
              className={`min-h-11 rounded-xl border border-solid px-2 py-2.5 text-sm font-semibold transition-colors ${trip.purpose === purpose ? "border-pass-navy bg-pass-action text-white" : "border-pass-line bg-pass-bg text-pass-muted hover:border-pass-blue"}`}
            >
              {purpose}
            </button>
          ))}
        </div>
      </fieldset>
      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <label
            htmlFor={durationId}
            className="shrink-0 text-xs font-medium text-pass-heading"
          >
            체류 기간
          </label>
          <p
            className="m-0 text-right text-xs font-semibold text-pass-alert compact:text-[10px]"
            aria-live="polite"
          >
            {period}
          </p>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <input
              id={durationId}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              className="min-h-11 w-28 min-w-0 rounded-none border-0 bg-pass-bg px-4 py-2.5 text-sm font-semibold text-pass-ink outline-none focus:border-pass-blue mobile:text-base compact:w-20"
              value={trip.stayDays || ""}
              onChange={(event) =>
                onChange({ stayDays: Number(event.target.value) })
              }
              aria-label="체류 기간"
            />
            <span className="text-sm text-pass-muted">일</span>
          </span>
          <div className="flex gap-2 compact:gap-1">
            {[3, 5, 14].map((stayDays) => (
              <button
                key={stayDays}
                type="button"
                aria-pressed={trip.stayDays === stayDays}
                onClick={() => onChange({ stayDays })}
                className={`min-h-8 rounded-xl border-0 px-3 py-2 text-xs font-semibold compact:px-2 ${trip.stayDays === stayDays ? "bg-pass-coral text-white" : "bg-pass-bg text-pass-ink"}`}
              >
                {stayDays}일
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
