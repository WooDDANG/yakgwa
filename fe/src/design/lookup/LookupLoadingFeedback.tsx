import { useEffect, useRef } from "react";
import DemoIcon from "../components/DemoIcon";
import PouchSkeleton from "./PouchSkeleton";

type LookupLoadingFeedbackProps = {
  phase: "ticket" | "fade" | "pouch";
  progress: number;
};

export default function LookupLoadingFeedback({
  phase,
  progress,
}: LookupLoadingFeedbackProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="pass-lookup-feedback text-pass-navy">
      <h2
        ref={headingRef}
        tabIndex={-1}
        className={[
          "m-0 mb-7 text-center font-display text-[30px] leading-normal font-bold break-keep outline-none mobile:text-2xl",
          phase === "pouch" ? "opacity-100" : "opacity-0",
        ].join(" ")}
      >
        <span
          key={phase === "pouch" ? "pouch" : "ticket"}
          className="pass-loading-copy"
        >
          {phase === "pouch"
            ? "의약품별 약 봉투 결과를 조회하고 있어요"
            : "티켓 절취선을 뜯어 반입 규정을 조회하고 있어요"}
        </span>
      </h2>
      <div className="pass-pouch-reveal px-5 mobile:px-1">
        <PouchSkeleton />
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
    </div>
  );
}
