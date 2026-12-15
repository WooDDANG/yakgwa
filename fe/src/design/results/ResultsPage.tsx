import { useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { countryOf } from "../model/catalog";
import { travelSummaryOf } from "../model/tripSummary";
import { useDemo } from "../model/useDemo";
import DemoResultNotice from "./DemoResultNotice";
import AssessmentDetailsDialog from "./AssessmentDetailsDialog";
import MedicationDetailsDialog from "./MedicationDetailsDialog";
import MedicationPouch from "./MedicationPouch";
import ResultStatusIcon from "./ResultStatusIcon";
import ResultSummaryCard from "./ResultSummaryCard";
import ResultCounts from "./ResultCounts";
import { resultStatusOf, statusOrder } from "./statusPresentation";

type SelectedDetails = {
  medicationId: string;
  kind: "medication" | "assessment";
};

export default function ResultsPage() {
  const { result, caution, session, setTrip } = useDemo();
  const navigate = useNavigate();
  const location = useLocation();
  const [selected, setSelected] = useState<SelectedDetails | null>(null);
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
  const selectedEntry = entries.find(
    ({ medication }) => medication.id === selected?.medicationId
  );

  return (
    <section
      aria-labelledby="results-title"
      className="mx-auto mt-8 w-[calc(100%-2rem)] max-w-[912px] pb-4 text-pass-navy mobile:mt-5"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-4">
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
        <ResultCounts
          medications={entries.map(({ medication }) => medication)}
        />
      </header>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-xs/5 text-pass-muted">
          {countryOf(trip.origin)?.name ?? trip.origin} →{" "}
          {countryOf(trip.destination)?.name ?? trip.destination} ·{" "}
          {travelSummaryOf(trip)}
        </p>
        <button
          type="button"
          onClick={() => {
            setTrip(structuredClone(trip));
            navigate("/lookup");
          }}
          className="min-h-9 rounded-full border-0 bg-white px-4 py-2 text-xs font-bold text-pass-navy hover:bg-pass-bg"
        >
          다시 조회하기
        </button>
      </div>
      <div className="mt-8">
        <DemoResultNotice metadata={result.metadata} />
      </div>
      <div className="mt-16 grid gap-y-8 tablet:mt-10 tablet:gap-y-12">
        {entries.map(({ medication, item }, index) => (
          <article
            key={medication.id}
            aria-label={medication.name + " 조회 결과"}
            className="grid grid-cols-[56px_270px_minmax(0,1fr)] items-center gap-x-12 tablet:grid-cols-1 tablet:gap-y-5"
          >
            <div className="flex items-center gap-3 tablet:justify-center">
              <ResultStatusIcon status={medication.status} />
              <span className="hidden text-sm font-semibold tablet:inline">
                약 봉투 {index + 1}
              </span>
            </div>
            <MedicationPouch
              medication={medication}
              index={index}
              emphasize={caution}
              onOpen={() =>
                setSelected({ medicationId: medication.id, kind: "assessment" })
              }
            />
            <ResultSummaryCard
              medication={medication}
              item={item}
              onMedicationOpen={() =>
                setSelected({ medicationId: medication.id, kind: "medication" })
              }
              onAssessmentOpen={() =>
                setSelected({ medicationId: medication.id, kind: "assessment" })
              }
            />
          </article>
        ))}
      </div>
      <p className="mt-8 mb-0 text-right text-[10px]/5 text-pass-muted">
        {session === "member" ? "기록에 저장됨 ✓" : "비회원 · 기록 저장 안 함"}
      </p>
      {location.state?.fromHistory && (
        <Link
          to="/history"
          className="mt-5 inline-block text-sm font-semibold text-pass-navy"
        >
          ← 조회 기록으로 돌아가기
        </Link>
      )}

      {selectedEntry && selected?.kind === "medication" && (
        <MedicationDetailsDialog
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
