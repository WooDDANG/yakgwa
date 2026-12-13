import { textActionClassName } from "../components/controlStyles";
import { useState } from "react";
import RouteArtwork from "../components/RouteArtwork";
import { countryOf, endDateOf, medicationOf } from "../model/fixtures";
import type { DemoPass } from "../model/types";
import { travelSummaryOf } from "../model/tripSummary";
import { statusPresentation } from "../results/statusPresentation";

type Props = { pass: DemoPass; onOpen: () => void; onDelete: () => void };

export default function HistoryCard({ pass, onOpen, onDelete }: Props) {
  const [confirming, setConfirming] = useState(false);
  const { trip } = pass;
  const destination = countryOf(trip.destination);
  const date = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(pass.createdAt));

  return (
    <article className="flex min-w-0 flex-col rounded-b-3xl bg-white shadow-pass">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${destination?.name ?? trip.destination} ${date} 조회 기록 결과 다시 보기`}
        data-action="조회 기록 결과 다시 보기"
        className="group block w-full flex-1 border-0 bg-transparent p-0 text-left text-pass-navy"
      >
        <span className="flex flex-col px-5 pt-4 pb-4">
          <span
            className="mb-2 flex h-3 items-stretch justify-center gap-1"
            aria-hidden="true"
          >
            <span className="w-1 bg-pass-navy" />
            <span className="w-0.5 bg-pass-navy" />
            <span className="w-2.5 bg-pass-coral" />
            <span className="w-1 bg-pass-navy" />
            <span className="ml-1.5 w-28 bg-pass-navy" />
          </span>
          <span className="mb-3 self-end rounded-full border border-solid border-pass-coral px-2 py-0.5 text-[10px]/4 font-semibold text-pass-coral">
            이전 조회
          </span>
          <span className="block overflow-hidden rounded-2xl bg-pass-navy">
            <span className="block px-4 pt-4 text-[10px]/4 font-bold tracking-[1.5px] text-pass-blue">
              {trip.mode === "simple"
                ? "TRAVEL DESTINATION"
                : "TRAVEL DESTINATION & DATE"}
            </span>
            {trip.mode !== "simple" && (
              <span className="mt-2 mx-4 inline-block rounded-full border border-solid border-pass-blue px-2.5 py-1 text-[10px]/4 font-medium text-white">
                {trip.startDate.replaceAll("-", ".")} –{" "}
                {endDateOf(trip).slice(5).replaceAll("-", ".")} ·{" "}
                {trip.stayDays} DAYS
              </span>
            )}
            <RouteArtwork trip={trip} compact />
          </span>
        </span>
        <span className="relative block border-0 border-t-2 border-dashed border-pass-line px-5 pt-4 pb-3">
          <span
            className="absolute -top-2.5 -left-2.5 size-5 rounded-full bg-pass-bg"
            aria-hidden="true"
          />
          <span
            className="absolute -top-2.5 -right-2.5 size-5 rounded-full bg-pass-bg"
            aria-hidden="true"
          />
          <span className="mb-3 flex items-center justify-between gap-2 text-[11px]/4">
            <b>조회한 의약품 목록</b>
            <span className="text-pass-blue">
              총 {trip.items.length}종 · {travelSummaryOf(trip)}
            </span>
          </span>
          <span className="flex flex-col gap-2">
            {trip.items.map((item) => {
              const medication = medicationOf(item.medicationId);
              if (!medication) return null;
              const presentation = statusPresentation[medication.status];
              return (
                <span
                  key={item.medicationId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-solid border-pass-line px-2.5 py-2 text-[10px]/[1.5]"
                >
                  <span className="flex items-center gap-1.5 font-semibold">
                    <span
                      className={`size-1.5 shrink-0 rounded-full ${presentation.badge}`}
                      aria-hidden="true"
                    />
                    {medication.name}
                  </span>
                  <span
                    className={`max-w-full rounded-full px-2 py-1 text-[9px]/[1.4] font-semibold break-keep ${presentation.badge}`}
                  >
                    {medication.displayLabel}
                  </span>
                </span>
              );
            })}
          </span>
        </span>
        <span className="mx-5 flex flex-wrap items-center justify-between gap-2 border-0 border-t border-dashed border-pass-line pt-3 pb-3 text-[10px]/4">
          <span className="text-pass-muted">
            조회일 {date} · {trip.mode === "simple" ? "간략 검색" : "상세 검색"}
          </span>
          <span className="font-semibold text-pass-coral group-hover:underline">
            결과 다시 보기 →
          </span>
        </span>
      </button>
      <div className="mx-5 mb-4">
        {confirming ? (
          <div className="rounded-xl bg-pass-bg px-3 py-3 text-xs/5">
            <p className="m-0 mb-2 text-pass-navy">
              이 조회 기록을 삭제할까요?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="min-h-8 rounded-full border border-solid border-pass-line bg-white px-3 text-xs text-pass-muted"
                onClick={() => setConfirming(false)}
              >
                취소
              </button>
              <button
                type="button"
                className="min-h-8 rounded-full border-0 bg-pass-coral px-3 text-xs font-semibold text-white"
                onClick={onDelete}
                aria-label={`${destination?.name} 기록 삭제 확인`}
              >
                삭제 확인
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className={
              textActionClassName +
              " min-h-8 rounded-full border-0 bg-transparent px-2 text-[10px] text-pass-muted hover:bg-pass-bg hover:text-pass-coral"
            }
            onClick={() => setConfirming(true)}
            aria-label={`${destination?.name} 기록 삭제`}
          >
            기록 삭제
          </button>
        )}
      </div>
    </article>
  );
}
