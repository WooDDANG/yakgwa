import Icon from "../Icon/Icon";
import CountryOptions from "./CountryOptions";
import { useCountrySelect } from "./useCountrySelect";
import type { Country } from "../../features/countries/useCountries";

type CountrySelectProps = {
  label: string;
  caption: string;
  value: string;
  options: Country[];
  onChange: (value: string) => void;
};

function CountrySelect({
  label,
  caption,
  value,
  options,
  onChange,
}: CountrySelectProps) {
  const dropdown = useCountrySelect(value, options, onChange);
  const selected = options.find((country) => country.code === value);

  return (
    <div className="flex min-w-0 flex-col items-center gap-[0.35rem]">
      <span className="text-xs/[14px] font-medium tracking-[0.2px]">
        {caption}
      </span>
      <button
        ref={dropdown.triggerRef}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={dropdown.open}
        aria-controls={dropdown.open ? dropdown.listId : undefined}
        aria-activedescendant={
          dropdown.open ? `${dropdown.listId}-${dropdown.active}` : undefined
        }
        className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border-0 px-1 py-[0.15rem] font-ticket text-[28px]/[28px] font-bold tracking-[1.4px] text-teal transition-colors hover:bg-mint tablet:text-2xl/6 compact:gap-1 compact:px-0 compact:text-lg/[18px] compact:tracking-normal ${dropdown.open ? "bg-mint" : "bg-transparent"}`}
        onClick={dropdown.toggle}
        onKeyDown={dropdown.onKeyDown}
        onBlur={dropdown.close}
      >
        <span className="truncate">{selected?.name ?? value}</span>
        <Icon
          name="chevron"
          size={18}
          className={`text-muted transition-transform compact:w-[14px] ${dropdown.open ? "rotate-180" : ""}`}
        />
      </button>
      <span className="mt-[0.2rem] text-base/normal font-semibold text-secondary">
        {selected?.code3}
      </span>
      {dropdown.open && (
        <CountryOptions
          id={dropdown.listId}
          label={label}
          listRef={dropdown.listRef}
          position={dropdown.position}
          options={options}
          value={value}
          active={dropdown.active}
          onActive={dropdown.setActive}
          onSelect={dropdown.select}
        />
      )}
    </div>
  );
}

export default CountrySelect;
