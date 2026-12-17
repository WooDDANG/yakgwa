import ResultActions from "./ResultActions";
import { useRef, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import AdminIcon from "../admin/AdminIcon";
import { countryOf } from "../model/catalog";
import { travelSummaryOf } from "../model/tripSummary";
import { useDemo } from "../model/useDemo";
import AssessmentDetailsDialog from "./AssessmentDetailsDialog";
import MedicationDetailsDialog from "./MedicationDetailsDialog";
import MedicationPouch from "./MedicationPouch";
import ResultStatusIcon from "./ResultStatusIcon";
import ResultSummaryCard from "./ResultSummaryCard";
import ResultCounts, { type ResultFilter } from "./ResultCounts";
import ResultList from "./ResultList";
import {
  resultStatusOf,
  statusOrder,
  statusPresentation,
} from "./statusPresentation";

type SelectedDetails = {
  medicationId: string;
  kind: "medication" | "assessment";
};

export default function ResultsPage() {
  const { result, caution, session, setTrip } = useDemo();
  const navigate = useNavigate();
  const location = useLocation();
  const stickyRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<SelectedDetails | null>(null);
  const [filter, setFilter] = useState<ResultFilter>("ALL");
  const [focusRequest, setFocusRequest] = useState<{
    medicationId: string;
    seq: number;
  } | null>(null);
  if (!result) return <Navigate to="/lookup" replace />;
  const { trip } = result;
  const entries = result.medications
    .flatMap((medication) => {
      const item = trip.items.find(
        ({ medicationId }) => medicationId === medication.id
      );
      return item ? [{ medication, item }] : [];
    })
    .sort(
      (a, b) =>
        statusOrder.indexOf(resultStatusOf(a.medication.status)) -
        statusOrder.indexOf(resultStatusOf(b.medication.status))
    );
  const filteredEntries =
    filter === "ALL"
      ? entries
      : entries.filter(
          ({ medication }) => resultStatusOf(medication.status) === filter
        );
  const selectedEntry = entries.find(
    ({ medication }) => medication.id === selected?.medicationId
  );

  function scrollToMedication(medicationId: string) {
    const isMobile =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 600px)").matches;
    if (isMobile) {
      setFocusRequest((previous) => ({
        medicationId,
        seq: (previous?.seq ?? 0) + 1,
      }));
      return;
    }

    const performScroll = () => {
      const target = document.querySelector<HTMLElement>(
        `[data-result-medication-id="${CSS.escape(medicationId)}"]`
      );
      if (!target) return;
      const reduced =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const stickyBottom =
        stickyRef.current?.getBoundingClientRect().bottom ?? 0;
      const rect = target.getBoundingClientRect();
      const visibleCenter =
        stickyBottom + (window.innerHeight - stickyBottom) / 2;
      const nextTop =
        window.scrollY + rect.top + rect.height / 2 - visibleCenter;
      window.scrollTo?.({
        top: Math.max(0, nextTop),
        behavior: reduced ? "auto" : "smooth",
      });
    };

    const isVisible = filteredEntries.some(
      ({ medication }) => medication.id === medicationId
    );
    if (!isVisible) {
      setFilter("ALL");
      requestAnimationFrame(() => requestAnimationFrame(performScroll));
    } else {
      performScroll();
    }
  }

  return (
    <section
      aria-labelledby="results-title"
      className="mx-auto mt-0 w-[calc(100%-2rem)] max-w-[912px] pb-4 text-pass-ink mobile:mt-5 mobile:-mb-16 mobile:pb-0"
    >
      <div
        ref={stickyRef}
        className="sticky top-[86px] z-20 -mx-2 bg-pass-bg px-2 pt-6 pb-4 mobile:static mobile:mx-0 mobile:flex mobile:flex-col mobile:px-0 mobile:pt-0 mobile:pb-3"
      >
        <header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
          <div className="flex items-center gap-2">
            {location.state?.fromHistory && (
              <button
                type="button"
                onClick={() => navigate("/history")}
                aria-label="조회 기록으로 돌아가기"
                data-action="조회 기록으로 돌아가기"
                className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-pass-ink transition-colors hover:bg-pass-panel focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pass-focus mobile:size-9"
              >
                <AdminIcon name="arrow" size={24} className="rotate-180" />
              </button>
            )}
            <h1
              id="results-title"
              className="m-0 flex items-center gap-3 font-display text-[30px]/[1.5] font-bold break-keep mobile:gap-2 mobile:text-[23px] compact:text-xl"
            >
              <img
                src="/images/design/results/title-pill.svg"
                alt=""
                className="h-8 w-9 -rotate-30 mobile:h-6 mobile:w-7"
              />
              약 봉투별 반입 조회 결과
            </h1>
          </div>
          <p className="m-0 ml-auto text-xs/5 text-pass-muted">
            {session === "member"
              ? "기록에 저장됨 ✓"
              : "비회원 · 기록 저장 안 함"}
          </p>
        </header>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[9999px] bg-pass-loading px-3 py-2 mobile:mt-3 mobile:rounded-3xl">
          <div className="flex flex-wrap items-center gap-2 mobile:grid mobile:w-full mobile:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setTrip(structuredClone(trip));
                navigate("/lookup");
              }}
              className="min-h-9 rounded-full border border-solid border-pass-muted bg-transparent px-4 py-2 text-xs font-bold text-pass-ink hover:bg-pass-panel/60 mobile:min-h-11 mobile:w-full"
            >
              다시 조회하기
            </button>
            <p className="m-0 inline-flex min-h-9 items-center rounded-full bg-pass-panel px-4 py-2 text-xs font-bold text-pass-ink mobile:min-h-11 mobile:w-full mobile:justify-center">
              {countryOf(trip.origin)?.name ?? trip.origin} →{" "}
              {countryOf(trip.destination)?.name ?? trip.destination}
              {travelSummaryOf(trip) && " · " + travelSummaryOf(trip)}
            </p>
          </div>
          <ResultCounts
            medications={entries.map(({ medication }) => medication)}
            selected={filter}
            onSelect={setFilter}
          />
          <ResultActions result={result} session={session} />
        </div>

        {filteredEntries.length > 0 && (
          <section
            aria-label="조회 의약품 요약 표"
            className="mt-3 overflow-hidden rounded-2xl border border-solid border-pass-card-line bg-pass-panel"
          >
            <div className="max-h-[156px] overflow-y-auto overscroll-contain [scrollbar-width:thin]">
              <div className="sticky top-0 z-10 grid grid-cols-2 border-0 border-b border-solid border-pass-details-line bg-pass-facts text-[11px]/5 font-bold tracking-[0.5px] text-pass-ink mobile:grid-cols-1">
                <div className="flex items-center justify-between border-0 border-r border-solid border-pass-details-line px-4 py-2 mobile:border-r-0">
                  <span>품목명</span>
                  <span>판정 결과</span>
                </div>
                <div className="flex items-center justify-between px-4 py-2 mobile:hidden">
                  <span>품목명</span>
                  <span>판정 결과</span>
                </div>
              </div>
              <ul className="m-0 grid list-none grid-cols-2 p-0 mobile:grid-cols-1">
                {filteredEntries.map(({ medication }, index) => {
                  const presentation =
                    statusPresentation[resultStatusOf(medication.status)];
                  return (
                    <li
                      key={medication.id}
                      className={`border-0 border-b border-solid border-pass-line ${index % 2 === 0 ? "border-r mobile:border-r-0" : ""}`}
                    >
                      <button
                        type="button"
                        data-hover="none"
                        data-action={`요약 표 이동 ${medication.name}`}
                        onClick={() => scrollToMedication(medication.id)}
                        className="flex h-10 w-full cursor-pointer items-center justify-between gap-2 border-0 bg-transparent px-4 text-left text-xs text-pass-ink transition-colors hover:bg-pass-pale"
                      >
                        <span className="min-w-0 truncate font-medium">
                          {medication.name}
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px]/4 font-semibold ${presentation.badge}`}
                        >
                          {presentation.label}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </section>
        )}
      </div>
      <div data-result-start className="contents mobile:flex mobile:flex-col">
        {filteredEntries.length ? (
          <ResultList
            key={filter}
            entries={filteredEntries}
            focusRequest={focusRequest}
            fromHistory={location.state?.fromHistory}
          >
            {({ medication, item }, index, mobile) => (
              <article
                key={medication.id}
                data-result-medication-id={medication.id}
                aria-label={medication.name + " 조회 결과"}
                className="grid grid-cols-[56px_270px_minmax(0,1fr)] items-center gap-x-12 tablet:grid-cols-1 tablet:gap-y-5 mobile:gap-y-2 mobile:[overflow-wrap:anywhere]"
              >
                <div className="flex items-center gap-3 tablet:justify-center mobile:hidden">
                  <ResultStatusIcon status={medication.status} />
                  <span className="hidden text-sm font-semibold tablet:inline">
                    약 봉투 {index + 1}
                  </span>
                </div>
                <MedicationPouch
                  compact={mobile}
                  medication={medication}
                  index={index}
                  emphasize={caution}
                  onOpen={() =>
                    setSelected({
                      medicationId: medication.id,
                      kind: "assessment",
                    })
                  }
                />
                <ResultSummaryCard
                  medication={medication}
                  item={item}
                  onMedicationOpen={() =>
                    setSelected({
                      medicationId: medication.id,
                      kind: "medication",
                    })
                  }
                  onAssessmentOpen={() =>
                    setSelected({
                      medicationId: medication.id,
                      kind: "assessment",
                    })
                  }
                />
              </article>
            )}
          </ResultList>
        ) : (
          <p className="mt-28 mb-16 text-center text-sm text-pass-muted">
            선택한 상태에 해당하는 의약품이 없어요.
          </p>
        )}
      </div>
      {selectedEntry && selected?.kind === "medication" && (
        <MedicationDetailsDialog
          singleMobileScroll
          medication={selectedEntry.medication}
          onClose={() => setSelected(null)}
        />
      )}
      {selectedEntry && selected?.kind === "assessment" && (
        <AssessmentDetailsDialog
          medication={selectedEntry.medication}
          item={selectedEntry.item}
          trip={trip}
          metadata={result.metadata}
          question={
            result.questions?.find(
              (question) =>
                question.medicationId === selectedEntry.medication.id &&
                question.kind === "quantity" &&
                question.state === "AWAITING_ANSWER"
            ) ?? null
          }
          onClose={() => setSelected(null)}
        />
      )}
    </section>
  );
}
