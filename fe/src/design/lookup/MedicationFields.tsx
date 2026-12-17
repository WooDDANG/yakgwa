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
import type { DemoMedication, DemoTrip, TripMedication } from "../model/types";
import MedicationDetailsDialog from "../results/MedicationDetailsDialog";
import { fieldClassName } from "./JourneyFields";
import {
  photoSearchErrorMessage,
  searchByPhoto,
  type PhotoSearchResult,
} from "./photoSearch";
import { useMedicationOptionsLayout } from "./useMedicationOptionsLayout";
import PhotoSearchLoading from "./PhotoSearchLoading";
import MobileMedicationSearch from "./MobileMedicationSearch";
import SearchingText from "./SearchingText";

type Props = {
  trip: DemoTrip;
  onChange: (items: TripMedication[]) => void;
  notify: (message: string) => void;
};

const MAX_VISIBLE_RESULTS = 20;

export default function MedicationFields({ trip, onChange, notify }: Props) {
  const [query, setQuery] = useState("");
  const [mobileSearch, setMobileSearch] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [active, setActive] = useState(-1);
  const [detailMedication, setDetailMedication] =
    useState<DemoMedication | null>(null);
  const listId = useId();
  const photoInput = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<
    | { status: "idle" }
    | { status: "reading" }
    | { status: "done"; result: PhotoSearchResult }
  >({ status: "idle" });
  const selected = new Set(trip.items.map((item) => item.medicationId));
  const found = useMedicationResults(query, {
    loadAllWhenEmpty: showOptions || mobileSearch,
  });
  const results =
    found.status === "success"
      ? found.medications
          .filter(({ medicationId }) => !selected.has(medicationId))
          .toSorted((left, right) =>
            left.productName.localeCompare(right.productName, "ko")
          )
          .slice(0, MAX_VISIBLE_RESULTS)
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
    setActive((current) =>
      current < 0 ? -1 : Math.min(current, results.length - 2)
    );
    if (!mobileSearch) notify(medication.productName + "을 담았어요.");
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
      <div className="flex gap-2 mobile:flex-wrap">
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setMobileSearch(true)}
          className="hidden min-h-12 flex-1 items-center gap-2 rounded-xl border border-solid border-pass-line bg-pass-bg px-3 text-left text-sm text-pass-muted mobile:flex compact:px-2"
        >
          <span
            aria-hidden="true"
            className="relative size-3 shrink-0 rounded-full border-2 border-solid border-current after:absolute after:top-2 after:left-2 after:h-0.5 after:w-1.5 after:rotate-45 after:bg-current"
          />
          <span className="whitespace-nowrap compact:text-xs">
            약 이름·성분명 검색
          </span>
        </button>
        {mobileSearch && (
          <MobileMedicationSearch
            query={query}
            onQuery={setQuery}
            results={results}
            status={found.status}
            count={trip.items.length}
            onAdd={add}
            onClose={() => {
              setMobileSearch(false);
              setQuery("");
              setActive(-1);
            }}
          />
        )}
        <div className="relative min-w-0 flex-1 mobile:hidden">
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
              showOptions && active >= 0 && results[active]
                ? listId + "-" + active
                : undefined
            }
            className={fieldClassName}
            autoComplete="off"
            onFocus={() => setShowOptions(true)}
            onBlur={(event) => {
              if (
                !event.currentTarget.parentElement?.contains(
                  event.relatedTarget
                )
              ) {
                setShowOptions(false);
                setActive(-1);
              }
            }}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(-1);
              setShowOptions(true);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setShowOptions(false);
                setActive(-1);
                return;
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setShowOptions(true);
                if (!results.length) return;
                setActive((index) => {
                  if (event.key === "ArrowDown") {
                    return index < 0
                      ? 0
                      : Math.min(results.length - 1, index + 1);
                  }
                  return index < 0
                    ? results.length - 1
                    : Math.max(0, index - 1);
                });
              }
              if (
                event.key === "Enter" &&
                showOptions &&
                active >= 0 &&
                results[active]
              ) {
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
              className={`absolute inset-x-0 z-20 m-0 box-border list-none overflow-y-auto overscroll-contain rounded-xl border border-solid border-pass-line bg-pass-panel p-1 shadow-pass ${layout.placement.above ? "bottom-[calc(100%+8px)]" : "top-[calc(100%+8px)]"}`}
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
                    className="flex min-h-14 w-full items-center justify-between gap-2 rounded-lg border-0 bg-transparent px-3 py-2 text-left text-pass-ink hover:bg-pass-bg"
                  >
                    <span className="min-w-0">
                      <strong className="block text-sm">
                        {medication.productName}
                      </strong>
                      <span className="text-xs text-pass-muted">
                        {describeMedication(medication)}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs font-semibold text-pass-info">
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
                  {found.status === "idle" ? (
                    "약 이름이나 성분을 입력해 주세요."
                  ) : found.status === "loading" ? (
                    <SearchingText />
                  ) : found.status === "error" ? (
                    "검색하지 못했어요. 잠시 후 다시 시도해 주세요."
                  ) : (
                    "검색 결과가 없거나 모두 담았어요."
                  )}
                </li>
              )}
            </ul>
          )}
        </div>
        <button
          type="button"
          onClick={() => photoInput.current?.click()}
          disabled={photo.status === "reading"}
          aria-label={photo.status === "reading" ? "사진 읽는 중" : "사진 추가"}
          title="사진 추가"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-solid border-pass-blue/40 bg-pass-bg p-0 hover:bg-pass-blue/10 disabled:opacity-50"
        >
          <span
            aria-hidden="true"
            className="block size-6 bg-pass-blue [mask-image:url('/images/design/camera-rounded-duotone.svg')] [mask-mode:alpha] [mask-position:center] [mask-repeat:no-repeat] [mask-size:contain]"
          />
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
      {photo.status === "reading" && <PhotoSearchLoading />}
      {photo.status === "done" && (
        <section
          aria-label="사진으로 찾은 약"
          className="mt-3 rounded-xl border border-solid border-pass-blue/40 bg-pass-panel p-3"
        >
          <p className="m-0 text-xs font-bold text-pass-ink">
            {photoCandidates.length
              ? `사진에서 "${photo.result.reading.productName}"을 읽었어요. 담을 약을 골라 주세요.`
              : photo.result.reading.isMedication
                ? "사진과 가까운 약을 찾지 못했어요. 이름으로 검색해 주세요."
                : "약으로 보이지 않아요. 약 포장이 보이게 다시 찍어 주세요."}
          </p>
          <ul className="m-0 grid list-none gap-1 p-0 not-empty:mt-2">
            {photoCandidates.map(({ medication }) => (
              <li key={medication.medicationId}>
                <button
                  type="button"
                  onClick={() => {
                    add(medication);
                    setPhoto({ status: "idle" });
                  }}
                  className="flex min-h-12 w-full items-center justify-between gap-2 rounded-lg border-0 bg-pass-bg px-3 py-2 text-left text-pass-ink hover:bg-pass-blue/10"
                >
                  <span className="min-w-0">
                    <strong className="block text-sm">
                      {medication.productName}
                    </strong>
                    <span className="text-xs text-pass-muted">
                      {describeMedication(medication)}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-semibold text-pass-info">
                    + 담기
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ul
        className="m-0 mt-3 grid grid-cols-1 list-none gap-2 p-0"
        aria-label="담은 약 목록"
      >
        {trip.items.map((item) => {
          const medication = medicationOf(item.medicationId);
          if (!medication) return null;
          return (
            <li
              key={item.medicationId}
              className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-solid border-pass-line px-4 py-3 mobile:px-3"
            >
              <div className="min-w-0">
                <h3 className="m-0 text-sm font-bold text-pass-ink">
                  <button
                    type="button"
                    onClick={() =>
                      setDetailMedication({
                        id: medication.medicationId,
                        name: medication.productName,
                        ingredient: describeMedication(medication),
                        unit: item.unit ?? "",
                        status: "NO_RESTRICTION_FOUND",
                        displayLabel: "",
                        reason: "",
                        nextAction: "",
                        evidence: [],
                        imageUrl: medication.imageUrl,
                      })
                    }
                    title={medication.productName}
                    data-action="담은 약 상세 보기"
                    className={
                      textActionClassName +
                      " m-0 block max-w-full truncate border-0 bg-transparent p-0 text-left text-sm font-bold text-pass-ink hover:underline"
                    }
                  >
                    {medication.productName}
                  </button>
                </h3>
                <p className="m-0 mt-1 truncate text-xs text-pass-muted">
                  {describeMedication(medication)}
                </p>
              </div>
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
                  " min-h-8 shrink-0 border-0 bg-transparent p-1 text-xs font-semibold text-pass-alert"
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
            className="mx-auto text-pass-info/60"
          />
          <p className="m-0 mt-2 text-xs text-pass-muted">
            검색해서 가져갈 약을 담아 주세요.
          </p>
        </div>
      )}
      {detailMedication && (
        <MedicationDetailsDialog
          singleMobileScroll
          medication={detailMedication}
          onClose={() => setDetailMedication(null)}
        />
      )}
    </div>
  );
}
