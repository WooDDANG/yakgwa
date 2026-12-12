import type { DemoTrip } from "../model/types";

export default function SearchModeFields({
  open,
  mode,
  onChange,
}: {
  open: boolean;
  mode: DemoTrip["mode"];
  onChange: (mode: DemoTrip["mode"]) => void;
}) {
  return (
    <div
      aria-hidden={!open}
      inert={!open}
      className={`pass-lookup-item grid transition-[grid-template-rows,opacity] duration-[320ms] ease-[cubic-bezier(.22,.72,.2,1)] motion-reduce:transition-none ${open ? "grid-rows-[1fr] opacity-100" : "pointer-events-none grid-rows-[0fr] opacity-0"}`}
    >
      <div className="min-h-0 overflow-hidden">
        <section
          aria-label="검색 방식"
          className="grid grid-cols-2 gap-2.5 pb-10"
        >
          {(
            [
              { value: "simple", label: "간략 검색" },
              { value: "detailed", label: "상세 검색" },
            ] as const
          ).map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => onChange(value)}
              data-motion="none"
              className={`min-h-11 rounded-[16px] border border-solid px-3 py-2.5 text-sm font-semibold transition-colors ${mode === value ? "border-pass-deep-coral bg-pass-coral text-white" : "border-pass-line bg-white text-pass-night hover:border-pass-blue hover:bg-pass-bg"}`}
            >
              {label}
            </button>
          ))}
        </section>
      </div>
    </div>
  );
}
