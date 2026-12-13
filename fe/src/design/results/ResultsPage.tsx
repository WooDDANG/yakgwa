import { textActionClassName } from "../components/controlStyles";
import { useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import DemoIcon from "../components/DemoIcon";
import { useDemo } from "../model/useDemo";
import { countryOf } from "../model/catalog";
import { travelSummaryOf } from "../model/tripSummary";
import AssessmentDetailsDialog from "./AssessmentDetailsDialog";
import MedicationPouch from "./MedicationPouch";
import DemoResultNotice from "./DemoResultNotice";
import { statusOrder, statusPresentation } from "./statusPresentation";

export default function ResultsPage() {
  const { result, session, setTrip, caution } = useDemo();
  const navigate = useNavigate();
  const location = useLocation();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (!result) return <Navigate to="/lookup" replace />;
  const { trip } = result;
  const destination = countryOf(trip.destination);
  const origin = countryOf(trip.origin);
  const entries = result.medications.flatMap((medication) => {
    const item = trip.items.find(
      ({ medicationId }) => medicationId === medication.id
    );
    return item ? [{ medication, item }] : [];
  });
  const selected = entries.find(
    ({ medication }) => medication.id === selectedId
  );
  const fromHistory = Boolean(location.state?.fromHistory);

  function editTrip() {
    setTrip(structuredClone(trip));
    navigate("/lookup");
  }

  return (
    <div className="mx-auto mt-8 w-[calc(100%-2rem)] max-w-[1088px] pb-16 text-pass-navy">
      <header className="flex min-h-[82px] flex-wrap items-center justify-between gap-x-5 gap-y-4 rounded-3xl bg-linear-to-r from-pass-navy to-pass-night px-6 py-5 text-white shadow-pass mobile:px-5">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <strong className="flex items-center gap-2.5 text-2xl/8">
            {origin?.code3 ?? trip.origin}{" "}
            <DemoIcon name="plane" size={15} className="text-pass-coral" />{" "}
            {destination?.code3 ?? trip.destination}
          </strong>
          <span className="text-xs/5 text-white/80">
            {origin?.name} → {destination?.name} · {travelSummaryOf(trip)}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {statusOrder.map((status) => {
            const matching = entries.filter(
              ({ medication }) => medication.status === status
            );
            if (!matching.length) return null;
            return (
              <span
                key={status}
                className={`flex items-center gap-1.5 rounded-full border border-solid border-white/25 px-3 py-2 text-[10px]/4 ${statusPresentation[status].badge}`}
              >
                <DemoIcon name={statusPresentation[status].icon} size={10} />
                {matching[0].medication.displayLabel} <b>{matching.length}종</b>
              </span>
            );
          })}
          <button
            type="button"
            onClick={editTrip}
            className="min-h-9 rounded-full border-0 bg-white px-4 py-2 text-xs font-bold text-pass-navy hover:bg-pass-bg"
          >
            입력 수정
          </button>
        </div>
      </header>

      <div className="mt-8 mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="m-0 font-display text-[27px]/[1.5] font-bold mobile:text-2xl">
            약 봉투별 반입 조회 결과
          </h1>
          <p className="mt-1 mb-0 text-xs/5 text-pass-muted">
            약 봉투를 누르면 반입 판정 상세를 확인할 수 있어요.
          </p>
        </div>
        <span className="text-xs/5 font-bold text-pass-blue">
          TOTAL {entries.length} POUCHES
        </span>
      </div>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-x-7 gap-y-8">
        {entries.map(({ medication, item }) => (
          <MedicationPouch
            key={medication.id}
            medication={medication}
            item={item}
            emphasize={caution}
            originCode={origin?.code3 ?? trip.origin}
            destinationCode={destination?.code3 ?? trip.destination}
            onOpen={() => setSelectedId(medication.id)}
          />
        ))}
      </div>

      <section
        className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-solid border-pass-line bg-white px-5 py-5"
        aria-label="결과 안내"
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="rounded-full bg-pass-bg px-3 py-1.5 text-xs font-bold">
            출국 전 유의사항
          </span>
          <DemoResultNotice />
        </div>
        <span className="rounded-full bg-pass-bg px-4 py-2 text-[11px] font-semibold">
          {session === "member"
            ? "기록에 저장됨 ✓"
            : "비회원 · 기록 저장 안 함"}
        </span>
      </section>

      {fromHistory && (
        <Link
          to="/history"
          className={
            textActionClassName +
            " mt-5 inline-block text-sm font-semibold text-pass-navy"
          }
        >
          ← 조회 기록으로 돌아가기
        </Link>
      )}

      {selected && (
        <AssessmentDetailsDialog
          medication={selected.medication}
          item={selected.item}
          trip={trip}
          question={
            result.questions?.find(
              (q) =>
                q.medicationId === selected.medication.id &&
                q.kind === "quantity" &&
                q.state === "AWAITING_ANSWER"
            ) ?? null
          }
          onClose={() => setSelectedId(null)}
        />
      )}
    </div>
  );
}
