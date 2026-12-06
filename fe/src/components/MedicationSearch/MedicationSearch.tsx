import { useState } from "react";
import type { ApiFailure } from "../../api/client";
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

const searchFailureMessages: Record<ApiFailure, string> = {
  "invalid-request": "검색어를 1~100자로 입력해 주세요.",
  "not-found": "의약품을 검색하지 못했어요. 잠시 후 다시 시도해 주세요.",
  unavailable:
    "지금은 의약품 정보를 확인할 수 없어요. 잠시 후 다시 시도해 주세요.",
  unreachable: "서버에 연결하지 못했어요. 네트워크 상태를 확인해 주세요.",
  unexpected: "의약품을 검색하지 못했어요. 잠시 후 다시 시도해 주세요.",
};

function MedicationSearch({
  query,
  selectedIds,
  onQueryChange,
  onAdd,
  onCamera,
}: MedicationSearchProps) {
  const [expanded, setExpanded] = useState(false);
  const results = useMedicationResults(query);
  const showResults = expanded && results.status !== "idle";

  return (
    <div className="flex items-start gap-2.5">
      <div
        className="relative min-w-0 flex-1"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setExpanded(false);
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
            aria-label="약 이름 또는 성분 검색"
            placeholder="약 이름을 입력하세요. (예: 타이레놀)"
            value={query}
            maxLength={100}
            onChange={(event) => {
              onQueryChange(event.target.value);
              setExpanded(true);
            }}
            onFocus={() => setExpanded(true)}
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
              results={results}
              selectedIds={selectedIds}
              onAdd={(medication) => {
                onAdd(medication);
                setExpanded(false);
              }}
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

type SearchResultsProps = {
  results: Exclude<MedicationResults, { status: "idle" }>;
  selectedIds: string[];
  onAdd: (medication: Medication) => void;
};

function SearchResults({ results, selectedIds, onAdd }: SearchResultsProps) {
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
        {searchFailureMessages[results.failure]}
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
        <ul className="m-0 list-none p-0">
          {medications.map((medication) => {
            const added = selectedIds.includes(medication.medicationId);
            return (
              <li key={medication.medicationId}>
                <button
                  className="flex w-full items-center justify-between gap-2 rounded-[10px] border-0 bg-white p-3 text-left enabled:hover:bg-mint disabled:cursor-default disabled:opacity-55"
                  type="button"
                  disabled={added}
                  onClick={() => onAdd(medication)}
                  aria-label={`${medication.productName} ${added ? "이미 추가됨" : "추가"}`}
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
                </button>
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
