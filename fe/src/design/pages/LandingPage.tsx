import { useState } from "react";
import { useNavigate } from "react-router";
import DemoIcon from "../components/DemoIcon";
import NightScene from "../components/NightScene";
import { useDemo } from "../model/useDemo";
import LoginDialog from "./LoginDialog";

function LandingPage() {
  const [showLogin, setShowLogin] = useState(false);
  const { enterGuest, resetTrip } = useDemo();
  const navigate = useNavigate();

  function startAsGuest() {
    resetTrip();
    enterGuest();
    navigate("/lookup");
  }

  return (
    <div className="relative isolate min-h-dvh overflow-hidden bg-linear-to-br from-pass-navy to-pass-night text-white">
      <NightScene hero className="absolute inset-0 -z-10" />
      <section
        className="relative mx-auto flex min-h-dvh w-[calc(100%-2rem)] max-w-[640px] flex-col items-center justify-center pt-60 pb-36 text-center mobile:pt-32 mobile:pb-40"
        aria-labelledby="landing-title"
      >
        <div className="mb-4 grid size-20 place-items-center rounded-[25px] border border-solid border-white/25 bg-white/10 shadow-pass mobile:size-16">
          <span className="grid size-11 place-items-center rounded-full border border-solid border-[#9fc8eb] text-white">
            <DemoIcon name="plane" size={26} />
          </span>
        </div>
        <h1
          id="landing-title"
          className="m-0 font-display text-[64px]/[1.3] font-bold tracking-[-2px] mobile:text-[52px]"
        >
          약과
        </h1>
        <p className="mt-5 mb-0 text-lg font-semibold text-white/90 mobile:text-base">
          출입국 의약품 반입 조회 서비스
        </p>
        <p className="mt-2 mb-0 text-sm/[1.8] break-keep text-[#9fc8eb] mobile:text-[13px]">
          여행 국가와 체류 기간, 복용 중인 약을 보딩패스에 담아
          <br className="mobile:hidden" /> 출국 전 반입 기준과 필요한 절차를
          확인하세요.
        </p>
        <div className="mt-10 grid w-full max-w-[320px] gap-3">
          <button
            type="button"
            className="min-h-[50px] rounded-full border-0 bg-pass-coral px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-[#de593d]"
            data-button-tone="primary"
            data-action="로그인 열기"
            onClick={() => setShowLogin(true)}
          >
            <span data-button-label>로그인하고 기록 저장하기</span>{" "}
            <span data-button-arrow aria-hidden="true">
              →
            </span>
          </button>
          <button
            type="button"
            className="min-h-[50px] rounded-full border border-solid border-white/30 bg-transparent px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/10"
            data-button-tone="secondary"
            data-action="비회원으로 시작"
            onClick={startAsGuest}
          >
            <span data-button-label>비회원으로 바로 시작하기</span>
          </button>
        </div>
      </section>
      {showLogin && <LoginDialog onClose={() => setShowLogin(false)} />}
    </div>
  );
}

export default LandingPage;
