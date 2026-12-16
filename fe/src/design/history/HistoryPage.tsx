import { useEffect, useRef } from "react";
import { Navigate, useNavigate } from "react-router";
import { useDemo } from "../model/useDemo";
import type { DemoPass } from "../model/types";
import HistoryCard from "./HistoryCard";
import historyClock from "./history-clock.svg";

export default function HistoryPage() {
  const { session, histories, historyLoading, openPass, resetTrip } = useDemo();
  const navigate = useNavigate();
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  if (session !== "member")
    return <Navigate to={session === "guest" ? "/lookup" : "/"} replace />;

  function newTrip() {
    resetTrip();
    navigate("/lookup");
  }

  async function showResult(pass: DemoPass) {
    if ((await openPass(pass)) && active.current)
      navigate("/results", { state: { fromHistory: true } });
  }

  return (
    <div className="mx-auto mt-[34px] w-[calc(100%-2rem)] max-w-[912px] pb-16 text-pass-navy tablet:mt-8">
      <header className="mb-[38px] flex items-center gap-3 tablet:mb-7">
        <img src={historyClock} alt="" width="32" height="32" />
        <h1 className="m-0 font-display text-[32px]/[1.4] font-bold mobile:text-[27px]">
          이전 검색 기록
        </h1>
      </header>
      {historyLoading && !histories.length ? (
        <p role="status" className="text-sm text-pass-muted">
          조회 기록을 불러오는 중이에요.
        </p>
      ) : histories.length ? (
        <section
          aria-label="조회 기록 목록"
          className="grid grid-cols-3 items-stretch gap-x-5 gap-y-[30px] max-[960px]:grid-cols-2 mobile:mx-auto mobile:max-w-[360px] mobile:grid-cols-1"
        >
          {histories.map((pass, index) => (
            <HistoryCard
              key={pass.id}
              pass={pass}
              index={index}
              onOpen={() => void showResult(pass)}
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
