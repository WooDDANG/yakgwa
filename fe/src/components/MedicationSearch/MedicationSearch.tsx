import { useId, useState } from "react";
import type { KeyboardEvent } from "react";
import { apiFailureMessage } from "../../api/failureMessages";
import Icon from "../Icon/Icon";
import { describeMedication } from "../../features/medication-search/format";
import type { Medication } from "../../features/medication-search/types";
import { useMedicationResults } from "../../features/medication-search/useMedicationResults";
import type { MedicationResults } from "../../features/medication-search/useMedicationResults";

type MedicationSearchProps = {
  query: string;
  selectedIds: string[];
  onQueryChange: (value: string) => void;
  onAdd: (medication: Medication) => void;
  onCamera: () => void;
};

const messageClassName = "p-3 text-sm/[1.8] text-muted";

const searchFailureOverrides = {
  "invalid-request": "검색어를 1~100자로 입력해 주세요.",
  "not-found": "의약품을 검색하지 못했어요. 잠시 후 다시 시도해 주세요.",
  unexpected: "의약품을 검색하지 못했어요. 잠시 후 다시 시도해 주세요.",
};

function MedicationSearch({
  query,
  selectedIds,
  onQueryChange,
  onAdd,
  onCamera,
}: MedicationSearchProps) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  // 가리키는 결과는 품목 ID로 기억한다. 결과가 바뀌어 그 품목이 없으면 아무것도 가리키지 않는다.
  const [activeId, setActiveId] = useState<string | null>(null);
  const results = useMedicationResults(query);
  const showResults = expanded && results.status !== "idle";
  const options =
    showResults && results.status === "success" ? results.medications : [];
  const active = options.find(({ medicationId }) => medicationId === activeId);

  function close() {
    setExpanded(false);
    setActiveId(null);
  }

  function add(medication: Medication) {
    if (selectedIds.includes(medication.medicationId)) return;
    onAdd(medication);
    close();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const index = active ? options.indexOf(active) : -1;
    // 결과가 닫혀 있으면 열기만 하고, 열려 있으면 가리키는 결과를 순환해 옮긴다.
    const move = (next: (count: number) => number) => {
      event.preventDefault();
      setExpanded(true);
      if (options.length > 0)
        setActiveId(options[next(options.length)].medicationId);
    };

    switch (event.key) {
      case "ArrowDown":
        return move((count) => (index + 1) % count);
      case "ArrowUp":
        return move((count) =>
          index < 0 ? count - 1 : (index - 1 + count) % count
        );
      case "Home":
      case "End":
        // 결과가 없으면 입력 안 커서 이동을 그대로 둔다.
        if (options.length === 0) return;
        return move((count) => (event.key === "Home" ? 0 : count - 1));
      case "Enter":
        if (!active) return;
        event.preventDefault();
        add(active);
        return;
      case "Escape":
        if (!showResults) return;
        // 검색 입력의 기본 Esc 동작(검색어 지우기)을 막고 결과만 닫는다.
        event.preventDefault();
        close();
        return;
    }
  }

  return (
    <div className="flex items-start gap-2.5">
      <div
        className="relative min-w-0 flex-1"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) close();
        }}
      >
        <form
          className="flex min-h-[52px] items-center gap-4 rounded-[18px] bg-surface py-0 pr-[0.6rem] pl-4 shadow-control mobile:gap-2 mobile:pl-3"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            setExpanded(true);
          }}
        >
          <Icon name="pill" size={26} className="mobile:w-[22px]" />
          <input
            className="min-w-0 w-full flex-1 border-0 bg-transparent px-0 py-3 text-sm/[normal] font-normal text-ink outline-none placeholder:text-muted placeholder:opacity-100 mobile:text-base/[normal]"
            type="search"
            role="combobox"
            aria-label="약 이름 또는 성분 검색"
            aria-autocomplete="list"
            aria-expanded={showResults}
            aria-controls={options.length > 0 ? listId : undefined}
            aria-activedescendant={
              active ? optionId(listId, active.medicationId) : undefined
            }
            placeholder="약 이름을 입력하세요. (예: 타이레놀)"
            value={query}
            maxLength={100}
            onChange={(event) => {
              onQueryChange(event.target.value);
              setExpanded(true);
              setActiveId(null);
            }}
            onFocus={() => setExpanded(true)}
            onKeyDown={onKeyDown}
            autoComplete="off"
          />
          <button
            className="grid h-10 w-9 shrink-0 place-items-center rounded-[10px] border-0 bg-transparent p-0 text-teal hover:bg-mint"
            type="submit"
            aria-label="약 검색"
          >
            <Icon name="search" />
          </button>
        </form>
        {showResults && (
          <section
            className="absolute top-[calc(100%+8px)] left-0 z-5 w-full rounded-2xl border border-solid border-border bg-white p-2 shadow-popover mobile:w-[calc(100%+58px)]"
            aria-label="의약품 검색 결과"
          >
            <SearchResults
              listId={listId}
              results={results}
              selectedIds={selectedIds}
              activeId={active?.medicationId ?? null}
              onActive={setActiveId}
              onAdd={add}
            />
          </section>
        )}
      </div>
      <button
        type="button"
        className="grid size-[52px] shrink-0 place-items-center rounded-[18px] border border-solid border-mint bg-mint p-0 text-teal shadow-control hover:bg-[color-mix(in_srgb,var(--color-mint)_90%,var(--color-teal))] mobile:w-12"
        aria-label="사진으로 약 찾기 (준비 중)"
        onClick={onCamera}
      >
        <Icon name="camera" size={21} />
      </button>
    </div>
  );
}

function optionId(listId: string, medicationId: string) {
  return `${listId}-${medicationId}`;
}

type SearchResultsProps = {
  listId: string;
  results: Exclude<MedicationResults, { status: "idle" }>;
  selectedIds: string[];
  activeId: string | null;
  onActive: (medicationId: string) => void;
  onAdd: (medication: Medication) => void;
};

function SearchResults({
  listId,
  results,
  selectedIds,
  activeId,
  onActive,
  onAdd,
}: SearchResultsProps) {
  if (results.status === "loading") {
    return (
      <p className={`m-0 ${messageClassName}`} role="status">
        의약품을 찾는 중이에요.
      </p>
    );
  }

  if (results.status === "error") {
    return (
      <p className={`m-0 ${messageClassName}`} role="alert">
        {apiFailureMessage(results.failure, searchFailureOverrides)}
      </p>
    );
  }

  const { medications } = results;
  return (
    <>
      <p className="m-0 px-3 py-2 text-xs/normal text-muted" role="status">
        검색 결과 · {medications.length}개
      </p>
      {medications.length > 0 ? (
        <ul
          id={listId}
          className="m-0 list-none p-0"
          role="listbox"
          aria-label="의약품 검색 결과"
          // 결과를 눌러도 검색 입력의 초점이 빠져 결과가 닫히지 않게 한다.
          onMouseDown={(event) => event.preventDefault()}
        >
          {medications.map((medication) => {
            const added = selectedIds.includes(medication.medicationId);
            const highlighted = medication.medicationId === activeId;
            return (
              <li
                id={optionId(listId, medication.medicationId)}
                key={medication.medicationId}
                role="option"
                aria-selected={highlighted}
                aria-disabled={added}
                aria-label={`${medication.productName} ${added ? "이미 추가됨" : "추가"}`}
                className={`flex w-full items-center justify-between gap-2 rounded-[10px] p-3 text-left aria-disabled:cursor-default aria-disabled:opacity-55 ${added ? "" : "cursor-pointer hover:bg-mint"} ${highlighted ? "bg-mint" : "bg-white"}`}
                onPointerMove={() => onActive(medication.medicationId)}
                onClick={() => onAdd(medication)}
              >
                <span className="min-w-0">
                  <strong className="block text-sm/normal font-semibold text-ink">
                    {medication.productName}
                  </strong>
                  <small className="mt-[0.2rem] block text-[0.8rem]/normal wrap-anywhere text-muted">
                    {describeMedication(medication)}
                  </small>
                </span>
                <span className="text-sm/normal whitespace-nowrap text-teal">
                  {added ? "추가됨" : "+ 추가"}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={`m-0 ${messageClassName}`}>
          일치하는 의약품이 없어요. 상품명을 다시 확인해 주세요.
        </p>
      )}
    </>
  );
}

export default MedicationSearch;
