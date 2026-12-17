import { useState, type ReactNode } from "react";
import { useCardPaging } from "../components/useCardPaging";
import { useResultScroll } from "./useResultScroll";
import type { DemoMedication, TripMedication } from "../model/types";
import {
  resultStatusOf,
  statusOrder,
  statusPresentation,
  type ResultStatus,
} from "./statusPresentation";

type Entry = { medication: DemoMedication; item: TripMedication };

export default function ResultList({
  entries,
  fromHistory = false,
  children,
}: {
  entries: Entry[];
  fromHistory?: boolean;
  children: (entry: Entry, index: number, mobile: boolean) => ReactNode;
}) {
  const [selected, setSelected] = useState<ResultStatus | null>(null);
  const active =
    selected ??
    (entries.length
      ? resultStatusOf(entries[0].medication.status)
      : statusOrder[0]);
  const filtered = entries.filter(
    ({ medication }) => resultStatusOf(medication.status) === active
  );
  const { listRef, current, mobile, updatePage, movePage, resetPage } =
    useCardPaging(filtered.length);
  const panelRef = useResultScroll(mobile);

  function select(status: ResultStatus) {
    if (status === active) return;
    resetPage();
    setSelected(status);
  }

  return (
    <div
      ref={panelRef}
      className={`mt-16 tablet:mt-10 mobile:mt-0 mobile:pt-3 ${fromHistory ? "mobile:sticky mobile:top-0 mobile:min-h-dvh mobile:pb-11" : ""}`}
    >
      {mobile && (
        <div
          role="tablist"
          aria-label="판정 상태"
          className="grid grid-cols-3 gap-1 rounded-2xl bg-pass-panel p-1"
        >
          {statusOrder.map((status, index) => {
            const presentation = statusPresentation[status];
            const count = entries.filter(
              ({ medication }) => resultStatusOf(medication.status) === status
            ).length;
            return (
              <button
                key={status}
                type="button"
                role="tab"
                id={`result-tab-${status}`}
                aria-controls="result-panel"
                aria-selected={active === status}
                tabIndex={active === status ? 0 : -1}
                className={`min-h-11 rounded-xl border-0 px-0 text-sm font-bold compact:text-xs ${active === status ? presentation.badge : "bg-transparent text-pass-muted"}`}
                onClick={() => select(status)}
                onKeyDown={(event) => {
                  const step =
                    event.key === "ArrowRight"
                      ? 1
                      : event.key === "ArrowLeft"
                        ? -1
                        : 0;
                  if (!step) return;
                  event.preventDefault();
                  const next =
                    statusOrder[
                      (index + step + statusOrder.length) % statusOrder.length
                    ];
                  select(next);
                  document.getElementById(`result-tab-${next}`)?.focus();
                }}
              >
                {presentation.label.replace(" ", "")}({count})
              </button>
            );
          })}
        </div>
      )}
      <div
        id="result-panel"
        role={mobile ? "tabpanel" : undefined}
        aria-labelledby={mobile ? `result-tab-${active}` : undefined}
      >
        <section
          ref={listRef}
          aria-label={mobile ? "약품별 조회 결과" : undefined}
          tabIndex={mobile && filtered.length > 1 ? 0 : undefined}
          onScroll={updatePage}
          onKeyDown={(event) => {
            if (!mobile || !["ArrowLeft", "ArrowRight"].includes(event.key))
              return;
            event.preventDefault();
            movePage(event.key === "ArrowRight" ? 1 : -1);
          }}
          className="grid gap-y-8 tablet:gap-y-12 mobile:-mx-3 mobile:flex mobile:items-start mobile:snap-x mobile:snap-mandatory mobile:overflow-x-auto mobile:overscroll-x-contain mobile:[scrollbar-width:none] mobile:[&::-webkit-scrollbar]:hidden"
        >
          {mobile
            ? filtered.map((entry, index) => (
                <div
                  key={entry.medication.id}
                  inert={index !== current}
                  className="grid min-h-[calc(100dvh-128px)] w-full min-w-0 shrink-0 snap-start snap-always grid-cols-1 items-center px-3 py-3"
                >
                  {children(entry, index, true)}
                </div>
              ))
            : entries.map((entry, index) => children(entry, index, false))}
        </section>
        {mobile && (
          <p
            role="status"
            className={`m-0 text-center text-sm font-medium tabular-nums text-pass-muted ${filtered.length ? "" : "grid min-h-[calc(100dvh-128px)] place-items-center mb-5"}`}
          >
            {filtered.length
              ? `${current + 1}/${filtered.length}`
              : "해당하는 약품이 없습니다."}
          </p>
        )}
      </div>
    </div>
  );
}
