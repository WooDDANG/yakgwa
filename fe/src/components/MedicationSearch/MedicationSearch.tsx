import { useState } from "react";
import Icon from "../Icon/Icon";
import { sampleMedications } from "../../features/medication-search/sampleData";

type MedicationSearchProps = {
  query: string;
  selectedIds: string[];
  onQueryChange: (value: string) => void;
  onAdd: (id: string) => void;
  onCamera: () => void;
};

function MedicationSearch({
  query,
  selectedIds,
  onQueryChange,
  onAdd,
  onCamera,
}: MedicationSearchProps) {
  const [expanded, setExpanded] = useState(false);
  const normalized = query.toLowerCase().replace(/\s/g, "");
  const matches = sampleMedications.filter((medication) =>
    `${medication.name}${medication.ingredient}`
      .toLowerCase()
      .replace(/\s/g, "")
      .includes(normalized)
  );
  const showResults = expanded && query.trim().length > 0;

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
            placeholder="약 이름을 입력하세요. (예: 타이레놀, 이부프로펜)"
            value={query}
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
            <p
              className="m-0 px-3 py-2 text-xs/normal text-muted"
              role="status"
            >
              예시 검색 결과 · {matches.length}개
            </p>
            {matches.length > 0 ? (
              <ul className="m-0 list-none p-0">
                {matches.map((medication) => {
                  const added = selectedIds.includes(medication.id);
                  return (
                    <li key={medication.id}>
                      <button
                        className="flex w-full items-center justify-between gap-2 rounded-[10px] border-0 bg-white p-3 text-left enabled:hover:bg-mint disabled:cursor-default disabled:opacity-55"
                        type="button"
                        disabled={added}
                        onClick={() => {
                          onAdd(medication.id);
                          setExpanded(false);
                        }}
                        aria-label={`${medication.name} ${added ? "이미 추가됨" : "추가"}`}
                      >
                        <span>
                          <strong className="block text-sm/normal font-semibold text-ink">
                            {medication.name}
                          </strong>
                          <small className="mt-[0.2rem] block text-[0.8rem]/normal text-muted">
                            {medication.ingredient}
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
              <div className="p-3 text-sm/[1.8] text-muted">
                일치하는 예시 의약품이 없어요.
                <br />
                타이레놀, 이지엔 또는 지르텍을 검색해 보세요.
              </div>
            )}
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

export default MedicationSearch;
