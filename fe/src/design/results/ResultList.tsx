import { useEffect, useRef, type ReactNode } from "react";
import { useCardPaging } from "../components/useCardPaging";
import { useResultScroll } from "./useResultScroll";
import type { DemoMedication, TripMedication } from "../model/types";

type Entry = { medication: DemoMedication; item: TripMedication };

export default function ResultList({
  entries,
  focusRequest,
  children,
}: {
  entries: Entry[];
  fromHistory?: boolean;
  focusRequest?: { medicationId: string; seq: number } | null;
  children: (entry: Entry, index: number, mobile: boolean) => ReactNode;
}) {
  const { listRef, current, mobile, updatePage, movePage, goToPage } =
    useCardPaging(entries.length);
  const panelRef = useResultScroll(mobile);
  const lastFocusSeq = useRef(0);

  useEffect(() => {
    if (!mobile || !focusRequest || focusRequest.seq === lastFocusSeq.current)
      return;
    lastFocusSeq.current = focusRequest.seq;
    const index = entries.findIndex(
      ({ medication }) => medication.id === focusRequest.medicationId
    );
    if (index >= 0) goToPage(index);
  }, [entries, focusRequest, goToPage, mobile]);

  return (
    <div ref={panelRef} className="mt-16 tablet:mt-10 mobile:mt-2 mobile:pt-0">
      <div id="result-panel">
        <section
          ref={listRef}
          aria-label={mobile ? "약품별 조회 결과" : undefined}
          tabIndex={mobile && entries.length > 1 ? 0 : undefined}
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
            ? entries.map((entry, index) => (
                <div
                  key={entry.medication.id}
                  inert={index !== current}
                  className="grid w-full min-w-0 shrink-0 snap-start snap-always grid-cols-1 px-3 py-2"
                >
                  {children(entry, index, true)}
                </div>
              ))
            : entries.map((entry, index) => children(entry, index, false))}
        </section>
        {mobile && entries.length > 0 && (
          <p
            role="status"
            className="m-0 mt-1 text-center text-sm font-medium tabular-nums text-pass-muted"
          >
            {current + 1}/{entries.length}
          </p>
        )}
      </div>
    </div>
  );
}
