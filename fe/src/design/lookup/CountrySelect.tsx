import { useCountrySelect } from "./useCountrySelect";
import type { CountryOption } from "./useCountrySelect";

type Props = {
  label: string;
  placeholder: string;
  value: string;
  options: CountryOption[];
  onChange: (value: string) => void;
};

function countryFlag(code: string) {
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return String.fromCodePoint(
    ...[...code].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65)
  );
}

export default function CountrySelect({
  label,
  placeholder,
  value,
  options,
  onChange,
}: Props) {
  const select = useCountrySelect(value, options, onChange);
  const selected = options.find(({ code }) => code === value);
  const choices = [{ code: "", code3: "", name: placeholder }, ...options];

  return (
    <div
      ref={select.rootRef}
      className="relative grid min-w-0 gap-1.5 text-xs font-medium text-pass-night"
      onBlur={(event) => {
        // 단계가 접혀 헤더로 초점이 이동할 때 열린 목록도 함께 닫는다.
        if (!event.currentTarget.contains(event.relatedTarget)) select.close();
      }}
    >
      <span>{label}</span>
      <div className="relative min-w-0">
        <button
          ref={select.triggerRef}
          type="button"
          role="combobox"
          aria-label={label}
          aria-haspopup="listbox"
          aria-expanded={select.open}
          aria-controls={select.open ? select.listId : undefined}
          aria-activedescendant={
            select.open ? select.optionId(select.activeCode) : undefined
          }
          data-motion="none"
          data-action={label + " 선택 열기"}
          className="flex min-h-[46px] w-full min-w-0 items-center gap-2 rounded-none border-0 bg-pass-bg px-[18px] py-2.5 text-left text-sm font-medium text-pass-night transition-colors hover:bg-pass-blue/15 focus-visible:!bg-pass-blue/20 focus-visible:!shadow-none focus-visible:!ring-0 focus-visible:!outline-none mobile:px-3 mobile:text-base"
          onClick={select.toggle}
          onKeyDown={select.onKeyDown}
        >
          <span className="min-w-0 flex-1 truncate">
            {selected?.name ?? placeholder}
            {selected && (
              <span aria-hidden="true" className="ml-1.5">
                {countryFlag(selected.code)}
              </span>
            )}
          </span>
          <span
            aria-hidden="true"
            className="grid size-4 shrink-0 place-items-center text-pass-slate"
          >
            <span
              className={
                select.open
                  ? "h-px w-3.5 bg-current"
                  : "mb-1 size-2 border-0 border-r-2 border-b-2 border-solid border-current rotate-45"
              }
            />
          </span>
        </button>
        {select.open && (
          <ul
            ref={select.listRef}
            id={select.listId}
            role="listbox"
            aria-label={label}
            style={{ maxHeight: select.placement.maxHeight }}
            className={`absolute inset-x-0 z-40 m-0 list-none overflow-y-auto overscroll-contain border border-solid border-pass-line bg-white p-0 ${select.placement.above ? "bottom-full" : "top-full"}`}
          >
            {choices.map((country) => {
              const chosen = country.code === value;
              const active = country.code === select.activeCode;
              const optionLabel = country.code
                ? `${country.name} (${country.code3})`
                : country.name;
              return (
                <li
                  key={country.code}
                  role="presentation"
                  className="border-0 border-b border-solid border-pass-line last:border-b-0"
                >
                  <button
                    id={select.optionId(country.code)}
                    type="button"
                    role="option"
                    aria-label={optionLabel}
                    aria-selected={chosen}
                    tabIndex={-1}
                    data-motion="none"
                    data-action={label + ": " + optionLabel}
                    className={`flex min-h-[50px] w-full min-w-0 items-center gap-2 rounded-none border-0 px-4 py-3 text-left text-sm transition-colors ${active ? "bg-pass-blue/15 text-pass-night" : chosen ? "bg-pass-bg text-pass-night" : "bg-white text-pass-muted hover:bg-pass-bg hover:text-pass-night"} ${chosen ? "font-semibold" : "font-medium"}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onPointerMove={() => select.setActiveCode(country.code)}
                    onClick={() => select.select(country.code)}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {country.name}
                      {country.code && (
                        <span aria-hidden="true" className="ml-1.5">
                          {countryFlag(country.code)}
                        </span>
                      )}
                    </span>
                    {country.code3 && (
                      <span className="font-pass-label text-[10px] font-semibold tracking-wide text-pass-blue">
                        {country.code3}
                      </span>
                    )}
                    <span className="grid size-3 shrink-0 place-items-center">
                      {chosen && (
                        <span
                          aria-hidden="true"
                          className="mb-1 h-2 w-1 border-0 border-r-2 border-b-2 border-solid border-pass-blue rotate-45"
                        />
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
