import { useState } from "react";
import ProductImage from "../ProductImage/ProductImage";
import StatusBadge from "../StatusBadge/StatusBadge";
import {
  countryName,
  type Countries,
} from "../../features/countries/useCountries";
import type { HistorySummary } from "../../features/history/useHistoryList";
import { AssessedAt } from "./AssessedAt";

export type HistoryCardProps = {
  history: HistorySummary;
  countries: Countries;
  reassessing: boolean;
  onDetails: () => void;
  onReassess: () => void;
  onDelete: () => Promise<void>;
};

// 실수로 지우지 않도록 삭제 버튼을 누르면 카드 안에서 한 번 더 확인한다.
function DeleteControl({ onDelete }: { onDelete: () => Promise<void> }) {
  const [step, setStep] = useState<"idle" | "confirming" | "deleting">("idle");

  if (step === "idle") {
    return (
      <button
        type="button"
        className="pill-btn-danger"
        onClick={() => setStep("confirming")}
      >
        삭제
      </button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2" role="group">
      <span className="text-sm/normal text-danger">이 기록을 삭제할까요?</span>
      <button
        type="button"
        className="pill-btn-danger"
        disabled={step === "deleting"}
        onClick={() => {
          setStep("deleting");
          // 삭제에 실패하면 목록을 다시 불러오므로, 카드가 남아 있으면 처음 상태로 돌린다.
          void onDelete().finally(() => setStep("idle"));
        }}
      >
        {step === "deleting" ? "삭제 중" : "삭제 확인"}
      </button>
      <button
        type="button"
        className="pill-btn"
        disabled={step === "deleting"}
        onClick={() => setStep("idle")}
      >
        취소
      </button>
    </div>
  );
}

export function HistoryCard({
  history,
  countries,
  reassessing,
  onDetails,
  onReassess,
  onDelete,
}: HistoryCardProps) {
  const destination = countryName(countries, history.destination);
  return (
    <article
      aria-label={`${destination} 조회 기록`}
      className="flex gap-4 rounded-[17px] border border-solid border-border px-4 py-4 mobile:flex-col mobile:gap-3"
    >
      <ProductImage
        imageUrl={history.thumbnailUrl}
        alt={`${destination} 조회 기록 대표 제품 사진`}
      />
      <div className="min-w-0 flex-1">
        <h2 className="m-0 text-base/normal font-bold">
          {countryName(countries, history.origin)} → {destination}
        </h2>
        <p className="!m-0 text-xs/normal">
          <AssessedAt value={history.assessedAt} /> · 정책 버전{" "}
          {history.policyVersion} · 약 {history.medicationCount}개
        </p>
        <ul className="m-0 mt-2 grid list-none gap-1.5 p-0">
          {history.items.map((item) => (
            <li
              key={item.medicationId}
              className="flex items-center justify-between gap-2 text-sm/normal"
            >
              <span className="min-w-0 truncate">{item.productName}</span>
              <StatusBadge status={item.status} label={item.displayLabel} />
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="pill-btn" onClick={onDetails}>
            상세보기
          </button>
          <button
            type="button"
            className="pill-btn"
            disabled={reassessing}
            onClick={onReassess}
          >
            재조회
          </button>
          <DeleteControl onDelete={onDelete} />
        </div>
      </div>
    </article>
  );
}
