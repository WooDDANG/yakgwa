import LoadingProgressIcon from "./LoadingProgressIcon";

export function LookupLoadingHeading({ running }: { running: boolean }) {
  return (
    <header
      hidden={!running}
      className="pass-lookup-heading h-0 overflow-hidden text-center"
    >
      <h2
        tabIndex={-1}
        className="m-0 px-0.5 font-display text-[30px] leading-[1.5] font-bold tracking-[-0.8px] break-keep outline-none mobile:text-[23px]"
      >
        반입 규정을 조회하고 있어요
      </h2>
    </header>
  );
}

export function LookupLoadingProgress({
  progress,
  running,
}: {
  progress: number;
  running: boolean;
}) {
  return (
    <div
      hidden={!running}
      className="[&[hidden]]:hidden pass-lookup-progress mx-auto mt-6 grid w-full max-w-[512px] gap-[9px] text-pass-ink"
    >
      <div className="flex items-baseline justify-between gap-5 text-sm leading-[1.6] mobile:text-xs compact:gap-3 compact:text-[11px]">
        <span role="status" className="font-semibold text-pass-heading">
          {progress === 100 ? "조회 완료" : "출입국 규정 데이터베이스 연결"}
        </span>
        <span className="shrink-0 font-pass-label font-bold tabular-nums">
          {progress}%
        </span>
      </div>
      <div className="flex min-h-[30px] items-center gap-3.5">
        <LoadingProgressIcon name="pin" className="text-pass-ink" />
        <div
          role="progressbar"
          aria-label="조회 진행률"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          className="relative h-[7px] flex-1 rounded-full border border-solid border-pass-line bg-pass-panel"
        >
          <div
            className="pass-progress-fill absolute inset-y-0 left-0 rounded-full bg-pass-navy"
            style={{ width: progress + "%" }}
          />
          <span
            className="pass-progress-plane absolute top-1/2 z-10 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-solid border-pass-line bg-pass-panel text-pass-alert shadow-sm"
            style={{ left: progress + "%" }}
          >
            <LoadingProgressIcon name="plane" />
          </span>
        </div>
        <LoadingProgressIcon name="pin" className="text-pass-info" />
      </div>
    </div>
  );
}
