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
          aria-labelledby="search-mode-title"
          className="mb-3 rounded-[17px] border border-solid border-pass-line/70 bg-white p-4"
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2
              id="search-mode-title"
              className="m-0 text-sm font-bold text-pass-navy"
            >
              검색 방식
            </h2>
            <span className="text-xs font-medium text-pass-blue">
              {mode ? "선택 완료" : "선택 필요"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3">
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
                className={`min-h-11 rounded-xl border border-solid px-3 py-3 text-sm font-bold transition-colors ${mode === value ? "border-pass-navy bg-pass-bg text-pass-navy ring-1 ring-pass-navy" : "border-pass-line bg-white text-pass-muted hover:border-pass-blue"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
