import { useState } from "react";
import { useNavigate } from "react-router";
import NightScene from "../components/NightScene";
import DesignPattern from "../components/DesignPattern";
import { useLandingTransition } from "../motion/LandingTransitionContext";
import { useDemo } from "../model/useDemo";
import LoginDialog from "./LoginDialog";

function LandingPage() {
  const { enterGuest, resetTrip } = useDemo();
  const transition = useLandingTransition();
  const navigate = useNavigate();
  const [fallbackLoginOpen, setFallbackLoginOpen] = useState(false);

  function startAsGuest() {
    resetTrip();
    enterGuest();
    if (transition) transition.enterLookup();
    else navigate("/lookup");
  }

  return (
    <div className="relative isolate min-h-dvh overflow-hidden bg-pass-landing-bg text-white">
      <NightScene hero className="absolute inset-0 -z-10" />
      <section
        className="relative mx-auto box-border flex min-h-dvh w-[calc(100%-2rem)] max-w-[640px] flex-col items-center justify-center pt-24 pb-32 text-center mobile:pt-40 mobile:pb-40"
        aria-labelledby="landing-title"
      >
        <h1
          id="landing-title"
          className="m-0 font-display text-[64px]/[1.2] font-bold tracking-[-2px] mobile:text-[52px]"
        >
          약과
        </h1>
        <p className="mt-4 mb-0 text-lg/[1.5] font-semibold text-white/90 mobile:text-base">
          출입국 의약품 반입 조회 서비스
        </p>
        <p className="mt-2 mb-0 text-sm/[1.7] break-keep text-pass-focus mobile:text-[13px]">
          여행 국가와 체류 기간, 복용 중인 약을 보딩패스에 담아
          <br className="mobile:hidden" /> 출국 전 반입 기준과 필요한 절차를
          확인하세요.
        </p>
        <div className="mt-10 grid w-full max-w-[320px] gap-3">
          <button
            type="button"
            className="relative isolate min-h-12 overflow-hidden rounded-full border-0 bg-pass-coral px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-pass-coral-hover"
            data-button-tone="primary"
            data-action="로그인 열기"
            onClick={() => {
              if (transition) transition.openLandingLogin();
              else setFallbackLoginOpen(true);
            }}
          >
            <DesignPattern tone="coral" />
            <span data-button-label>로그인하고 기록 저장하기</span>
          </button>
          <button
            type="button"
            className="min-h-[50px] rounded-full border border-solid border-white/25 bg-transparent px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/10"
            data-button-tone="secondary"
            data-action="비회원으로 시작"
            onClick={startAsGuest}
          >
            <span data-button-label>비회원으로 바로 시작하기</span>
          </button>
        </div>
      </section>
      {fallbackLoginOpen && (
        <LoginDialog onClose={() => setFallbackLoginOpen(false)} />
      )}
    </div>
  );
}

export default LandingPage;
