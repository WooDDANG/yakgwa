import { textActionClassName } from "../components/controlStyles";
import { useId, useState } from "react";
import DemoIcon from "../components/DemoIcon";
import { demoMedications, medicationOf } from "../model/fixtures";
import type { DemoMedication, DemoTrip, TripMedication } from "../model/types";
import { fieldClassName } from "./JourneyFields";
import { useMedicationOptionsLayout } from "./useMedicationOptionsLayout";

type Props = {
  trip: DemoTrip;
  onChange: (items: TripMedication[]) => void;
  notify: (message: string) => void;
};

export default function MedicationFields({ trip, onChange, notify }: Props) {
  const [query, setQuery] = useState("");
  const [showOptions, setShowOptions] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const selected = new Set(trip.items.map((item) => item.medicationId));
  const results = demoMedications.filter(
    (medication) =>
      !selected.has(medication.id) &&
      (medication.name + " " + medication.ingredient)
        .toLowerCase()
        .includes(query.trim().toLowerCase())
  );

  const layout = useMedicationOptionsLayout(
    showOptions,
    results.length,
    active,
    setShowOptions
  );

  function add(medication: DemoMedication) {
    if (selected.has(medication.id)) return;
    onChange([...trip.items, { medicationId: medication.id, quantity: "" }]);
    setQuery("");
    setShowOptions(false);
    setActive(0);
    notify(medication.name + "을 담았어요.");
  }

  return (
    <div>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <input
            ref={layout.inputRef}
            type="search"
            value={query}
            placeholder="약 이름 또는 성분명 검색"
            role="combobox"
            aria-label="약 이름 또는 성분 검색"
            aria-autocomplete="list"
            aria-expanded={showOptions}
            aria-controls={listId}
            aria-activedescendant={
              showOptions && results[active] ? listId + "-" + active : undefined
            }
            className={fieldClassName}
            autoComplete="off"
            onFocus={() => setShowOptions(true)}
            onBlur={(event) => {
              if (
                !event.currentTarget.parentElement?.contains(
                  event.relatedTarget
                )
              )
                setShowOptions(false);
            }}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
              setShowOptions(true);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setShowOptions(false);
                return;
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setShowOptions(true);
                setActive((index) =>
                  Math.max(
                    0,
                    Math.min(
                      results.length - 1,
                      index + (event.key === "ArrowDown" ? 1 : -1)
                    )
                  )
                );
              }
              if (event.key === "Enter" && showOptions && results[active]) {
                event.preventDefault();
                add(results[active]);
              }
            }}
          />
          {showOptions && (
            <ul
              ref={layout.listRef}
              id={listId}
              role="listbox"
              aria-label="의약품 검색 결과"
              style={{ maxHeight: layout.placement.maxHeight }}
              className={`absolute inset-x-0 z-20 m-0 box-border list-none overflow-y-auto overscroll-contain rounded-xl border border-solid border-pass-line bg-white p-1 shadow-pass ${layout.placement.above ? "bottom-[calc(100%+8px)]" : "top-[calc(100%+8px)]"}`}
            >
              {results.map((medication, index) => (
                <li
                  key={medication.id}
                  id={listId + "-" + index}
                  role="option"
                  aria-selected={index === active}
                  className={index === active ? "rounded-lg bg-pass-bg" : ""}
                >
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => add(medication)}
                    className="flex min-h-14 w-full items-center justify-between gap-2 rounded-lg border-0 bg-transparent px-3 py-2 text-left text-pass-navy hover:bg-pass-bg"
                  >
                    <span className="min-w-0">
                      <strong className="block text-sm">
                        {medication.name}
                      </strong>
                      <span className="text-xs text-pass-muted">
                        {medication.ingredient}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs font-semibold text-pass-blue">
                      + 담기
                    </span>
                  </button>
                </li>
              ))}
              {!results.length && (
                <li
                  role="presentation"
                  className="px-3 py-4 text-xs text-pass-muted"
                >
                  검색 결과가 없거나 모두 담았어요.
                </li>
              )}
            </ul>
          )}
        </div>
        <button
          type="button"
          onClick={() => notify("사진 추가 버튼을 눌렀어요.")}
          className="shrink-0 rounded-xl border border-solid border-pass-blue/40 bg-pass-bg px-4 py-2 text-sm font-semibold text-pass-navy hover:bg-pass-blue/10 mobile:px-3"
        >
          사진 추가
        </button>
      </div>
      <ul
        className="m-0 mt-3 grid list-none gap-2 p-0"
        aria-label="담은 약 목록"
      >
        {trip.items.map((item) => {
          const medication = medicationOf(item.medicationId);
          if (!medication) return null;
          return (
            <li
              key={item.medicationId}
              className="flex items-center justify-between gap-3 rounded-xl border border-solid border-pass-line bg-pass-bg px-4 py-3 mobile:px-3"
            >
              <div className="min-w-0">
                <h3 className="m-0 text-sm font-bold text-pass-navy">
                  {medication.name}
                </h3>
                <p className="m-0 mt-1 text-xs text-pass-muted">
                  {medication.ingredient}
                </p>
              </div>
              <button
                type="button"
                aria-label={medication.name + " 삭제"}
                onClick={() =>
                  onChange(
                    trip.items.filter(
                      (selectedItem) =>
                        selectedItem.medicationId !== item.medicationId
                    )
                  )
                }
                className={
                  textActionClassName +
                  " min-h-8 shrink-0 border-0 bg-transparent p-1 text-xs font-semibold text-pass-coral"
                }
              >
                삭제
              </button>
            </li>
          );
        })}
      </ul>
      {!trip.items.length && (
        <div className="mt-3 rounded-xl border border-dashed border-pass-line py-6 text-center">
          <DemoIcon
            name="pill"
            size={28}
            className="mx-auto text-pass-blue/60"
          />
          <p className="m-0 mt-2 text-xs text-pass-muted">
            검색해서 가져갈 약을 담아 주세요.
          </p>
        </div>
      )}
    </div>
  );
}
