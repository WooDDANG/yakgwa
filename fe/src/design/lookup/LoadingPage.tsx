import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router";
import DemoIcon from "../components/DemoIcon";
import RouteArtwork from "../components/RouteArtwork";
import { useDemo } from "../model/useDemo";
import { countryOf } from "../model/fixtures";
import PouchSkeleton from "./PouchSkeleton";
import { readyTrip } from "./validation";
import "./loading-animations.css";

export default function LoadingPage() {
  const { trip, completeLookup } = useDemo();
  const navigate = useNavigate();
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<"ticket" | "fade" | "pouch">("ticket");
  const completionRef = useRef(completeLookup);
  const finishedRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ready = readyTrip(trip);
  const country = countryOf(trip.destination);
  const origin = countryOf(trip.origin);

  useEffect(() => {
    completionRef.current = completeLookup;
  }, [completeLookup]);

  useEffect(() => {
    if (!ready) return;
    headingRef.current?.focus({ preventScroll: true });
    const reducedMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)"
    );
    const duration = reducedMotion?.matches ? 1000 : 4400;
    const started = Date.now();

    function finish() {
      if (finishedRef.current) return;
      finishedRef.current = true;
      completionRef.current();
      navigate("/results", { replace: true });
    }

    function tick() {
      const elapsed = Date.now() - started;
      // 디자인용 진행률이다. 마지막 200ms에는 100% 상태를 보여 준다.
      setProgress(
        Math.min(100, Math.round((elapsed / (duration - 200)) * 100))
      );
      setPhase(
        reducedMotion?.matches || elapsed >= 2200
          ? "pouch"
          : elapsed >= 1500
            ? "fade"
            : "ticket"
      );
      if (elapsed >= duration) finish();
    }

    tick();
    const timer = window.setInterval(tick, 80);
    const completed = window.setTimeout(finish, duration);
    // 백그라운드 탭에서 돌아와도 실제 경과 시간에 맞는 장면을 보여 준다.
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(completed);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [ready, navigate]);

  if (!ready) return <Navigate to="/lookup" replace />;

  const stubContent = (
    <>
      <div>
        <p className="m-0 text-[10px] tracking-widest text-pass-blue">
          BOARDING PASS
        </p>
        <p className="m-0 mt-1.5 text-xs font-medium">
          {origin?.code3} → {country?.code3} · 의약품 {trip.items.length}종
        </p>
      </div>
      <span className="shrink-0 rounded-full bg-white/15 px-5 py-3 text-xs font-bold text-white/65">
        조회 중
      </span>
    </>
  );

  return (
    <section
      className="mx-auto mt-8 w-[calc(100%-2rem)] max-w-[760px] pb-20 text-pass-navy mobile:mt-3"
      aria-labelledby="loading-title"
    >
      <header className="mb-9 text-center mobile:mb-7">
        <h1
          id="loading-title"
          ref={headingRef}
          tabIndex={-1}
          className="m-0 font-display text-[30px] leading-normal font-bold outline-none mobile:text-2xl"
        >
          <span
            key={phase === "pouch" ? "pouch" : "ticket"}
            className="pass-loading-copy"
          >
            {phase === "pouch"
              ? "의약품별 약 봉투 결과를 조회하고 있어요"
              : "티켓 절취선을 뜯어 반입 규정을 조회하고 있어요"}
          </span>
        </h1>
        <p className="m-0 mt-2 text-sm leading-relaxed text-pass-muted">
          {origin?.name} → {country?.name} · {trip.purpose} {trip.stayDays}일 ·
          의약품 {trip.items.length}종
        </p>
      </header>
      <div
        data-phase={phase}
        className="pass-lookup-stage relative mx-auto min-h-[540px] max-w-[560px] overflow-hidden mobile:min-h-[540px]"
        aria-hidden="true"
      >
        <div className="pass-ticket">
          <div className="pass-ticket-paper relative z-10 rounded-t-[25px] bg-white shadow-pass">
            <div className="px-8 pt-7 pb-5 mobile:px-5">
              <p className="m-0 text-right text-[11px] font-bold tracking-widest text-pass-muted">
                YAKGWA PASS
              </p>
              <h2 className="m-0 mt-2 font-display text-[30px] font-bold mobile:text-2xl">
                의약품 반입 조회
              </h2>
            </div>
            <RouteArtwork trip={trip} compact />
            <div className="h-10" />
          </div>
          <div className="pass-ticket-stub-slot relative">
            <div className="pass-ticket-guide absolute inset-x-0 top-3 z-0 flex -translate-y-1/2 items-center gap-3 text-pass-coral">
              <DemoIcon name="scissors" size={13} />
              <span className="flex-1 border-0 border-t border-dashed border-pass-coral" />
              <span className="shrink-0 rounded-full border border-solid border-pass-coral/40 bg-white px-4 py-1.5 text-[10px] font-bold tracking-widest">
                TEAR &amp; VERIFY
              </span>
              <span className="flex-1 border-0 border-t border-dashed border-pass-coral" />
            </div>
            <div className="pass-ticket-retained-edge absolute inset-x-0 top-0 z-10 h-3 bg-pass-navy" />
            <div className="pass-ticket-stub pass-ticket-stub-fixed relative z-10 flex min-h-[108px] items-center justify-between gap-4 rounded-b-[25px] bg-pass-navy px-8 pt-7 pb-5 text-white shadow-pass mobile:px-5">
              {stubContent}
            </div>
            <div className="pass-ticket-stub pass-ticket-stub-peeling absolute inset-x-0 top-0 z-20 flex min-h-[108px] items-center justify-between gap-4 rounded-b-[25px] bg-pass-navy px-8 pt-7 pb-5 text-white shadow-pass mobile:px-5">
              {stubContent}
            </div>
            <span className="pass-ticket-perforation pointer-events-none absolute top-3 right-5 left-5 z-30 border-0 border-t border-dashed border-white/45" />
          </div>
        </div>
        <div className="pass-pouch-reveal absolute inset-x-0 top-0 px-5 mobile:px-1">
          <PouchSkeleton />
        </div>
      </div>
      <div className="pass-lookup-progress mx-auto mt-5 max-w-[512px] px-2">
        <div className="mb-3 flex items-center justify-between gap-4 text-xs font-semibold">
          <span role="status">
            {progress === 100
              ? "조회 완료"
              : phase === "pouch"
                ? "약 봉투 결과 생성 중"
                : "출입국 규정 데이터베이스 연결"}
          </span>
          <span className="tabular-nums">{progress}%</span>
        </div>
        <div className="flex min-h-[30px] items-center gap-3">
          <DemoIcon name="pin" size={19} className="text-pass-navy" />
          <div
            role="progressbar"
            aria-label="조회 진행률"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            className="relative h-2 flex-1 rounded-full border border-solid border-pass-line bg-white"
          >
            <div
              className="pass-progress-fill h-full rounded-full bg-pass-navy"
              style={{ width: progress + "%" }}
            />
            <span
              className="pass-progress-plane absolute top-1/2 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-solid border-pass-line bg-white text-pass-coral shadow-sm"
              style={{ left: progress + "%" }}
            >
              <DemoIcon name="plane" size={10} />
            </span>
          </div>
          <DemoIcon name="pin" size={19} className="text-pass-blue" />
        </div>
      </div>
    </section>
  );
}
