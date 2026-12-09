import DemoIcon from "../components/DemoIcon";
import { useCountrySelect } from "./useCountrySelect";
import type { CountryOption } from "./useCountrySelect";

type Props = {
  label: string;
  placeholder: string;
  value: string;
  options: CountryOption[];
  onChange: (value: string) => void;
};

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
      className="relative grid min-w-0 gap-1.5 text-xs font-medium text-pass-muted"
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
          className={`flex min-h-11 w-full min-w-0 items-center gap-2 rounded-xl border border-solid px-4 py-2.5 text-left text-sm text-pass-navy focus:border-pass-blue focus-visible:!shadow-none focus-visible:!ring-0 focus-visible:!outline-none mobile:text-base ${select.open ? "border-pass-blue bg-white" : "border-pass-line bg-pass-bg hover:border-pass-blue/70"}`}
          onClick={select.toggle}
          onKeyDown={select.onKeyDown}
        >
          <span
            className={`min-w-0 flex-1 truncate ${selected ? "" : "text-pass-muted"}`}
          >
            {selected?.name ?? placeholder}
          </span>
          {selected && (
            <span className="rounded-md bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-pass-blue">
              {selected.code3}
            </span>
          )}
          <DemoIcon
            name="chevron"
            size={12}
            className={`text-pass-blue transition-transform motion-reduce:transition-none ${select.open ? "rotate-180" : ""}`}
          />
        </button>
        {select.open && (
          <ul
            ref={select.listRef}
            id={select.listId}
            role="listbox"
            aria-label={label}
            style={{ maxHeight: select.placement.maxHeight }}
            className={`absolute inset-x-0 z-40 m-0 grid list-none gap-1 overflow-y-auto overscroll-contain rounded-2xl border border-solid border-pass-line bg-white p-1.5 shadow-pass-popover ${select.placement.above ? "bottom-[calc(100%+8px)]" : "top-[calc(100%+8px)]"}`}
          >
            {choices.map((country) => {
              const chosen = country.code === value;
              const active = country.code === select.activeCode;
              const optionLabel = country.code
                ? `${country.name} (${country.code3})`
                : country.name;
              return (
                <li key={country.code} role="presentation">
                  <button
                    id={select.optionId(country.code)}
                    type="button"
                    role="option"
                    aria-label={optionLabel}
                    aria-selected={chosen}
                    tabIndex={-1}
                    data-motion="none"
                    data-action={label + ": " + optionLabel}
                    className={`flex min-h-11 w-full min-w-0 items-center gap-2 rounded-xl border-0 px-3 py-2.5 text-left text-sm transition-colors ${active ? "bg-pass-blue/15 text-pass-navy" : chosen ? "bg-pass-blue/10 text-pass-navy" : "bg-white text-pass-muted hover:bg-pass-blue/10 hover:text-pass-navy"} ${chosen ? "font-semibold" : "font-medium"}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onPointerMove={() => select.setActiveCode(country.code)}
                    onClick={() => select.select(country.code)}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {country.name}
                    </span>
                    {country.code3 && (
                      <span className="rounded-md bg-pass-bg px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-pass-blue">
                        {country.code3}
                      </span>
                    )}
                    <span className="grid size-4 shrink-0 place-items-center">
                      {chosen && (
                        <DemoIcon
                          name="check"
                          size={12}
                          className="text-pass-blue"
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
