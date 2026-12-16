import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import DesignModal from "../components/DesignModal";
import DesignPattern from "../components/DesignPattern";
import { useDemo } from "../model/useDemo";
import type { DemoMedication, DemoPass } from "../model/types";
import LoginDialog from "../pages/LoginDialog";
import { lightButton } from "../pages/pageStyles";
import MedicationDetailsDialog from "../results/MedicationDetailsDialog";
import HistoryCard from "./HistoryCard";
import historyClock from "./history-clock.svg";

export default function HistoryPage() {
  const {
    session,
    sessionChecked,
    histories,
    historyLoading,
    openPass,
    removeHistory,
    resetTrip,
  } = useDemo();
  const [showLogin, setShowLogin] = useState(false);
  const [detailMedication, setDetailMedication] =
    useState<DemoMedication | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DemoPass | null>(null);
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  function newTrip() {
    resetTrip();
    navigate("/lookup");
  }

  async function showResult(pass: DemoPass) {
    if ((await openPass(pass)) && active.current)
      navigate("/results", { state: { fromHistory: true } });
  }

  async function confirmDelete(close: () => void) {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    const removed = await removeHistory(deleteTarget.id);
    if (!active.current) return;
    setDeleting(false);
    if (removed) close();
  }

  return (
    <div className="mx-auto mt-[34px] w-[calc(100%-2rem)] max-w-[912px] pb-16 text-pass-navy tablet:mt-8">
      <header className="mb-[38px] flex items-center gap-3 tablet:mb-7">
        <img src={historyClock} alt="" width="32" height="32" />
        <h1 className="m-0 font-display text-[32px]/[1.4] font-bold mobile:text-[27px]">
          이전 검색 기록
        </h1>
      </header>
      {!sessionChecked ? (
        <p role="status" className="my-16 text-center text-pass-muted">
          로그인 정보를 확인하고 있어요.
        </p>
      ) : session !== "member" ? (
        <section className="flex min-h-[320px] flex-col items-center justify-center gap-8 px-6 text-center mobile:min-h-[300px] mobile:gap-6">
          <h2 className="m-0 text-2xl font-bold text-pass-navy mobile:text-xl">
            로그인이 필요한 서비스입니다.
          </h2>
          <button
            type="button"
            onClick={() => setShowLogin(true)}
            data-button-tone="primary"
            data-action="기록 로그인 열기"
            className="relative isolate min-h-12 w-full max-w-[320px] overflow-hidden rounded-full border-0 bg-pass-coral px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-pass-coral-hover"
          >
            <DesignPattern tone="coral" />
            <span data-button-label>로그인하고 기록 저장하기</span>
          </button>
        </section>
      ) : historyLoading && !histories.length ? (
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
              onDelete={() => setDeleteTarget(pass)}
              onSelectMedication={setDetailMedication}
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
      {showLogin && (
        <LoginDialog
          onClose={() => setShowLogin(false)}
          returnTo="/history"
          preserveTrip
        />
      )}
      {detailMedication && (
        <MedicationDetailsDialog
          medication={detailMedication}
          onClose={() => setDetailMedication(null)}
        />
      )}
      {deleteTarget && (
        <DesignModal
          title="기록을 삭제할까요?"
          onClose={() => {
            if (!deleting) setDeleteTarget(null);
          }}
        >
          {(close) => (
            <>
              <p className="mt-0 mb-6 text-sm/[1.8] text-pass-muted">
                선택한 조회 기록을 삭제합니다. 삭제한 기록은 되돌릴 수 없어요.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  className={lightButton}
                  disabled={deleting}
                  onClick={close}
                >
                  취소
                </button>
                <button
                  type="button"
                  className="min-h-11 rounded-full border-0 bg-pass-coral px-5 py-3 text-sm font-bold text-white hover:bg-pass-coral-hover disabled:cursor-not-allowed disabled:opacity-45"
                  disabled={deleting}
                  onClick={() => void confirmDelete(close)}
                  data-action="조회 기록 삭제 확인"
                >
                  확인
                </button>
              </div>
            </>
          )}
        </DesignModal>
      )}
    </div>
  );
}
