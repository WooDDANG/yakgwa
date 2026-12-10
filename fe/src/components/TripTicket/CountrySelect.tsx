import Icon from "../Icon/Icon";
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
  const selected = options.find((country) => country.code === value);

  return (
    <div className="flex min-w-0 flex-col items-center gap-[0.35rem]">
      <span className="text-xs/[14px] font-medium tracking-[0.2px]">
        {caption}
      </span>
      <div className="relative inline-flex max-w-full items-center">
        <select
          aria-label={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="max-w-full cursor-pointer appearance-none rounded-lg border-0 bg-transparent py-[0.15rem] pr-6 pl-1 text-center font-ticket text-[28px]/[28px] font-bold tracking-[1.4px] text-teal transition-colors hover:bg-mint tablet:text-2xl/6 compact:pr-5 compact:pl-0 compact:text-lg/[18px] compact:tracking-normal"
        >
          {options.map((country) => (
            <option key={country.code} value={country.code}>
              {country.name}
            </option>
          ))}
        </select>
        <Icon
          name="chevron"
          size={18}
          className="pointer-events-none absolute right-1 text-muted compact:right-0 compact:w-[14px]"
        />
      </div>
      <span className="mt-[0.2rem] text-base/normal font-semibold text-secondary">
        {selected?.code3}
      </span>
    </div>
  );
}

export default CountrySelect;
