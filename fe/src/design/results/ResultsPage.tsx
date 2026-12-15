import { useState } from "react";
import { Navigate } from "react-router";
import { useDemo } from "../model/useDemo";
import { medicationOf } from "../model/fixtures";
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
  const { result, caution } = useDemo();
  const [selected, setSelected] = useState<SelectedDetails | null>(null);
  if (!result) return <Navigate to="/lookup" replace />;
  const { trip } = result;
  const entries = trip.items
    .flatMap((item) => {
      const medication = medicationOf(item.medicationId);
      return medication ? [{ medication, item }] : [];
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
        디자인 확인용 예시 데이터입니다.
      </p>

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
          onClose={() => setSelected(null)}
        />
      )}
    </section>
  );
}
