import { textActionClassName } from "../components/controlStyles";
import { useId, useRef, useState } from "react";
import DemoIcon from "../components/DemoIcon";
import { useMedicationResults } from "../../features/medication-search/useMedicationResults";
import {
  describeMedication,
  medicationUnits,
} from "../../features/medication-search/format";
import type { Medication } from "../../features/medication-search/types";
import { medicationOf, rememberMedication } from "../model/catalog";
import type { DemoTrip, TripMedication } from "../model/types";
import { fieldClassName } from "./JourneyFields";
import { validQuantity } from "./validation";
import {
  photoSearchErrorMessage,
  searchByPhoto,
  type PhotoSearchResult,
} from "./photoSearch";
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
  const photoInput = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<
    | { status: "idle" }
    | { status: "reading" }
    | { status: "done"; result: PhotoSearchResult }
  >({ status: "idle" });
  const selected = new Set(trip.items.map((item) => item.medicationId));
  const found = useMedicationResults(query);
  const results =
    found.status === "success"
      ? found.medications.filter(
          ({ medicationId }) => !selected.has(medicationId)
        )
      : [];

  const layout = useMedicationOptionsLayout(
    showOptions,
    results.length,
    active,
    setShowOptions
  );

  function add(medication: Medication) {
    if (selected.has(medication.medicationId)) return;
    rememberMedication(medication);
    onChange([
      ...trip.items,
      {
        medicationId: medication.medicationId,
        quantity: "",
        unit: medicationUnits(medication)[0] ?? "",
      },
    ]);
    setQuery("");
    setShowOptions(false);
    setActive(0);
    notify(medication.productName + "을 담았어요.");
  }

  async function readPhoto(file: File) {
    setPhoto({ status: "reading" });
    try {
      const result = await searchByPhoto(file);
      setPhoto({ status: "done", result });
    } catch (error) {
      setPhoto({ status: "idle" });
      notify(photoSearchErrorMessage(error));
    }
  }

  const photoCandidates =
    photo.status === "done"
      ? photo.result.candidates.filter(
          ({ medication }) => !selected.has(medication.medicationId)
        )
      : [];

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
                  key={medication.medicationId}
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
                        {medication.productName}
                      </strong>
                      <span className="text-xs text-pass-muted">
                        {describeMedication(medication)}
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
                  {found.status === "idle"
                    ? "약 이름이나 성분을 입력해 주세요."
                    : found.status === "loading"
                      ? "검색하는 중이에요."
                      : found.status === "error"
                        ? "검색하지 못했어요. 잠시 후 다시 시도해 주세요."
                        : "검색 결과가 없거나 모두 담았어요."}
                </li>
              )}
            </ul>
          )}
        </div>
        <button
          type="button"
          onClick={() => photoInput.current?.click()}
          disabled={photo.status === "reading"}
          className="shrink-0 rounded-xl border border-solid border-pass-blue/40 bg-pass-bg px-4 py-2 text-sm font-semibold text-pass-navy hover:bg-pass-blue/10 mobile:px-3"
        >
          {photo.status === "reading" ? "읽는 중…" : "사진 추가"}
        </button>
        <input
          ref={photoInput}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          aria-label="약 사진 선택"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void readPhoto(file);
          }}
        />
      </div>
      {photo.status === "done" && (
        <section
          aria-label="사진으로 찾은 약"
          className="mt-3 rounded-xl border border-solid border-pass-blue/40 bg-white p-3"
        >
          <p className="m-0 mb-2 text-xs font-bold text-pass-navy">
            {photoCandidates.length
              ? `사진에서 "${photo.result.reading.productName}"을 읽었어요. 담을 약을 골라 주세요.`
              : photo.result.reading.isMedication
                ? "사진과 가까운 약을 찾지 못했어요. 이름으로 검색해 주세요."
                : "약으로 보이지 않아요. 약 포장이 보이게 다시 찍어 주세요."}
          </p>
          <ul className="m-0 grid list-none gap-1 p-0">
            {photoCandidates.map(({ medication }) => (
              <li key={medication.medicationId}>
                <button
                  type="button"
                  onClick={() => {
                    add(medication);
                    setPhoto({ status: "idle" });
                  }}
                  className="flex min-h-12 w-full items-center justify-between gap-2 rounded-lg border-0 bg-pass-bg px-3 py-2 text-left text-pass-navy hover:bg-pass-blue/10"
                >
                  <span className="min-w-0">
                    <strong className="block text-sm">
                      {medication.productName}
                    </strong>
                    <span className="text-xs text-pass-muted">
                      {describeMedication(medication)}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-semibold text-pass-blue">
                    + 담기
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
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
                  {medication.productName}
                </h3>
                <p className="m-0 mt-1 text-xs text-pass-muted">
                  {describeMedication(medication)}
                </p>
              </div>
              <label className="flex shrink-0 items-center gap-1 text-xs text-pass-muted">
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="수량"
                  aria-label={medication.productName + " 수량"}
                  value={item.quantity}
                  onChange={(event) =>
                    onChange(
                      trip.items.map((other) =>
                        other.medicationId === item.medicationId
                          ? { ...other, quantity: event.target.value }
                          : other
                      )
                    )
                  }
                  aria-invalid={!validQuantity(item.quantity)}
                  className="h-8 w-16 rounded-lg border border-solid border-pass-line bg-white px-2 text-right text-sm text-pass-navy aria-invalid:border-pass-coral"
                />
                {item.unit}
              </label>
              <button
                type="button"
                aria-label={medication.productName + " 삭제"}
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
