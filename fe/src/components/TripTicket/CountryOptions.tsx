import { createPortal } from "react-dom";
import type { CSSProperties, RefObject } from "react";
import type { Country } from "../../features/countries/useCountries";

type CountryOptionsProps = {
  id: string;
  label: string;
  listRef: RefObject<HTMLUListElement | null>;
  position: CSSProperties;
  options: Country[];
  value: string;
  active: string;
  onActive: (code: string) => void;
  onSelect: (code: string) => void;
};

function CountryOptions({
  id,
  label,
  listRef,
  position,
  options,
  value,
  active,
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
      {options.map((country) => {
        const selected = country.code === value;
        const highlighted = country.code === active;

        return (
          <li
            id={`${id}-${country.code}`}
            key={country.code}
            role="option"
            aria-selected={selected}
            className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-sm/5 transition-colors ${selected ? "bg-mint font-semibold text-teal" : "text-secondary"} ${highlighted ? "bg-mint" : "hover:bg-soft"}`}
            onPointerMove={() => onActive(country.code)}
            onClick={() => onSelect(country.code)}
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
