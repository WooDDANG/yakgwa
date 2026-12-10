import DemoIcon from "../components/DemoIcon";
import { travelSummaryOf } from "../model/tripSummary";
import { countryOf } from "../model/fixtures";
import type { DemoTrip } from "../model/types";

export function LookupLoadingHeading({
  trip,
  running,
  pouchCopy,
}: {
  trip: DemoTrip;
  running: boolean;
  pouchCopy: boolean;
}) {
  const origin = countryOf(trip.origin);
  const destination = countryOf(trip.destination);
  return (
    <header
      hidden={!running}
      className="pass-lookup-heading h-0 overflow-hidden text-center"
    >
      <h2
        tabIndex={-1}
        className="m-0 px-0.5 font-display text-[30px] leading-[1.45] font-bold tracking-[-0.8px] break-keep outline-none mobile:text-[23px]"
      >
        {pouchCopy
          ? "의약품별 약 봉투 결과를 조회하고 있어요"
          : "티켓 절취선을 뜯어 반입 규정을 조회하고 있어요"}
      </h2>
      <p className="m-0 mt-2 text-[13px] leading-[1.6] text-pass-muted mobile:mx-auto mobile:max-w-[310px] mobile:px-1.5 mobile:text-[11px] mobile:break-keep">
        {origin?.name} → {destination?.name} · {travelSummaryOf(trip)}·{" "}
        {pouchCopy
          ? "반입 기준 및 주의 성분 정리 중"
          : `의약품 ${trip.items.length}종 대조 중`}
      </p>
    </header>
  );
}

export function LookupLoadingProgress({
  progress,
  running,
  pouch,
}: {
  progress: number;
  running: boolean;
  pouch: boolean;
}) {
  return (
    <div
      hidden={!running}
      className="[&[hidden]]:hidden pass-lookup-progress mx-auto mt-6 grid w-full max-w-[512px] gap-[9px] text-pass-navy"
    >
      <div className="flex items-baseline justify-between gap-5 text-xs leading-[1.6] compact:gap-3 compact:text-[11px]">
        <span role="status" className="font-semibold">
          {progress === 100
            ? "조회 완료"
            : pouch
              ? "약 봉투 결과 생성 중"
              : "출입국 규정 데이터베이스 연결"}
        </span>
        <span className="shrink-0 font-bold tabular-nums">{progress}%</span>
      </div>
      <div className="flex min-h-[30px] items-center gap-3.5">
        <DemoIcon name="pin" size={20} className="text-pass-navy" />
        <div
          role="progressbar"
          aria-label="조회 진행률"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          className="relative h-[7px] flex-1 rounded-full border border-solid border-pass-line bg-white"
        >
          <div
            className="pass-progress-fill absolute inset-y-0 left-0 rounded-full bg-pass-navy"
            style={{ width: progress + "%" }}
          />
          <span
            className="pass-progress-plane absolute top-1/2 z-10 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-solid border-pass-line bg-white text-pass-coral shadow-sm"
            style={{ left: progress + "%" }}
          >
            <DemoIcon name="plane" size={14} />
          </span>
        </div>
        <DemoIcon name="pin" size={20} className="text-pass-blue" />
      </div>
    </div>
  );
}
