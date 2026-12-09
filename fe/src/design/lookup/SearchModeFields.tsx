import type { DemoTrip } from "../model/types";

export default function SearchModeFields({
  mode,
  onChange,
}: {
  mode: DemoTrip["mode"];
  onChange: (mode: DemoTrip["mode"]) => void;
}) {
  return (
    <section
      aria-labelledby="search-mode-title"
      className="rounded-[17px] border border-solid border-pass-line/70 bg-white p-4"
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
  );
}
