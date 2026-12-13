import { Navigate, useNavigate } from "react-router";
import { useDemo } from "../model/useDemo";
import type { DemoPass } from "../model/types";
import HistoryCard from "./HistoryCard";

export default function HistoryPage() {
  const {
    session,
    histories,
    historyLoading,
    openPass,
    removeHistory,
    resetTrip,
  } = useDemo();
  const navigate = useNavigate();
  if (session !== "member")
    return <Navigate to={session === "guest" ? "/lookup" : "/"} replace />;

  function newTrip() {
    resetTrip();
    navigate("/lookup");
  }

  async function showResult(pass: DemoPass) {
    if (await openPass(pass))
      navigate("/results", { state: { fromHistory: true } });
  }

  return (
    <div className="mx-auto mt-8 w-[calc(100%-2rem)] max-w-[1088px] pb-16 text-pass-navy">
      <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 font-display text-[30px]/[1.4] font-bold mobile:text-[27px]">
            이전 조회 기록
          </h1>
          <p className="mt-2 mb-0 text-xs/[1.8] text-pass-muted">
            조회했던 여정과 약 목록을 보딩패스로 모았어요. 카드를 눌러 결과를
            다시 확인하세요.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full border border-solid border-pass-line bg-white px-4 py-2 text-xs font-bold">
            전체 {histories.length}건
          </span>
          <button
            type="button"
            className="min-h-10 rounded-full border-0 bg-pass-navy px-4 py-2 text-xs font-semibold text-white hover:bg-pass-night"
            onClick={newTrip}
          >
            + 새 티켓 조회
          </button>
        </div>
      </header>
      {historyLoading && !histories.length ? (
        <p role="status" className="text-sm text-pass-muted">
          조회 기록을 불러오는 중이에요.
        </p>
      ) : histories.length ? (
        <section
          aria-label="조회 기록 목록"
          className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] items-start gap-x-7 gap-y-7"
        >
          {histories.map((pass) => (
            <HistoryCard
              key={pass.id}
              pass={pass}
              onOpen={() => void showResult(pass)}
              onDelete={() => removeHistory(pass.id)}
            />
          ))}
        </section>
      ) : (
        <section className="rounded-3xl border border-dashed border-pass-line bg-white px-6 py-20 text-center">
          <h2 className="m-0 font-display text-2xl font-bold">
            아직 보관된 티켓이 없어요
          </h2>
          <p className="mt-3 mb-6 text-sm/6 text-pass-muted">
            새 여정과 가져갈 약을 담아 첫 보딩패스를 만들어 보세요.
          </p>
          <button
            type="button"
            onClick={newTrip}
            className="min-h-11 rounded-full border-0 bg-pass-coral px-6 py-3 text-sm font-semibold text-white"
          >
            새 티켓 만들기 →
          </button>
        </section>
      )}
    </div>
  );
}
