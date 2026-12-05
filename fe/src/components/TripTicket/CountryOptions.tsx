import { createPortal } from "react-dom";
import type { CSSProperties, RefObject } from "react";
import { countries } from "../../features/medication-search/sampleData";
import type { CountryCode } from "../../features/medication-search/types";

type CountryOptionsProps = {
  id: string;
  label: string;
  listRef: RefObject<HTMLUListElement | null>;
  position: CSSProperties;
  value: CountryCode;
  active: CountryCode;
  excluded: CountryCode;
  onActive: (code: CountryCode) => void;
  onSelect: (code: CountryCode) => void;
};

function CountryOptions({
  id,
  label,
  listRef,
  position,
  value,
  active,
  excluded,
  onActive,
  onSelect,
}: CountryOptionsProps) {
  return createPortal(
    <ul
      id={id}
      ref={listRef}
      role="listbox"
      aria-label={label}
      style={position}
      className="fixed z-20 m-0 list-none overflow-y-auto overscroll-contain rounded-2xl border border-solid border-border bg-white p-1.5 font-body shadow-popover"
      onMouseDown={(event) => event.preventDefault()}
    >
      {countries.map((country) => {
        const selected = country.code === value;
        const disabled = country.code === excluded;
        const highlighted = country.code === active;

        return (
          <li
            id={`${id}-${country.code}`}
            key={country.code}
            role="option"
            aria-selected={selected}
            aria-disabled={disabled}
            className={`flex min-h-11 items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-sm/5 transition-colors ${disabled ? "cursor-not-allowed text-muted opacity-45" : `cursor-pointer ${selected ? "bg-mint font-semibold text-teal" : "text-secondary"} ${highlighted ? "bg-mint" : "hover:bg-soft"}`}`}
            onPointerMove={() => {
              if (!disabled) onActive(country.code);
            }}
            onClick={() => {
              if (!disabled) onSelect(country.code);
            }}
          >
            <span
              aria-hidden="true"
              className={`grid size-3.5 shrink-0 place-items-center rounded-full border border-solid ${selected ? "border-teal bg-teal" : "border-border"}`}
            >
              {selected && <span className="size-1.5 rounded-full bg-white" />}
            </span>
            <span className="flex-1 whitespace-nowrap">{country.name}</span>
            <span
              className={`font-ticket text-[11px]/4 tracking-wide ${selected ? "text-teal" : "text-muted"}`}
            >
              {country.code3}
            </span>
          </li>
        );
      })}
    </ul>,
    document.body
  );
}

export default CountryOptions;
