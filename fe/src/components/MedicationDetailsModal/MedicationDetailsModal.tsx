import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { apiFailureMessage } from "../../api/failureMessages";
import { useApiGet } from "../../api/useApiGet";
import EvidenceLinks from "../EvidenceLinks/EvidenceLinks";
import Icon from "../Icon/Icon";
import ProductImage from "../ProductImage/ProductImage";
import StatusBadge from "../StatusBadge/StatusBadge";
import type { DecisionStatus, Evidence } from "../../features/assessment/types";
import { formatStrengths } from "../../features/medication-search/format";
import type { Medication } from "../../features/medication-search/types";

// BE 약 상세 응답(`GET /api/medications/{medicationId}`)의 형태를 따른다.
type CountrySummary = {
  countryCode: string;
  countryName: string;
  status: DecisionStatus;
  displayLabel: string;
  evidence: Evidence[];
};

type MedicationDetail = Medication & {
  policyVersion: string;
  reviewedOn: string;
  disclaimer: string;
  medicationClass: "OTC" | "PRESCRIPTION";
  approvedDosage: string | null;
  countrySummaries: {
    noRestrictionOrConditional: (CountrySummary & { summary: string })[];
    restricted: (CountrySummary & { reason: string })[];
    undetermined: (CountrySummary & { summary: string })[];
  };
  recentUpdates: {
    updatedAt: string;
    countryCode: string;
    summary: string;
    sourceAuthority: string | null;
    sourceUrl: string;
  }[];
};

type MedicationDetailsModalProps = {
  medication: Medication;
  onClose: () => void;
};

const notFoundMessage =
  "이 의약품의 상세 정보를 찾을 수 없어요. 검색에서 다시 골라 주세요.";
const detailFailureOverrides = {
  "not-found": notFoundMessage,
  "invalid-request": notFoundMessage,
  unexpected: "상세 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
};

const medicationClassLabels: Record<
  MedicationDetail["medicationClass"],
  string
> = {
  OTC: "일반의약품",
  PRESCRIPTION: "전문의약품",
};

function MedicationDetailsModal({
  medication,
  onClose,
}: MedicationDetailsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const state = useApiGet<MedicationDetail>(
    `/medications/${encodeURIComponent(medication.medicationId)}`
  );
  const detail = state.status === "success" ? state.data : null;
  const shown = detail ?? medication;

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousOverflow = document.body.style.overflow;

    document.body.style.overflow = "hidden";
    dialog?.showModal();

    return () => {
      dialog?.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const details = [
    { label: "의약품", value: shown.productName },
    { label: "성분·함량", value: formatStrengths(shown) },
    { label: "제형", value: shown.dosageForm },
    { label: "업체", value: shown.manufacturer },
    { label: "분류", value: shown.category },
    {
      label: "구분",
      value: detail && medicationClassLabels[detail.medicationClass],
    },
    { label: "허가 용법", value: detail?.approvedDosage },
  ].filter(
    (item): item is { label: string; value: string } =>
      typeof item.value === "string" && item.value.length > 0
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[480px] overflow-y-auto overscroll-contain rounded-[22px] border border-solid border-border bg-white p-0 text-ink shadow-modal backdrop:bg-[#0c252b]/38 backdrop:backdrop-blur-[3px]"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="p-7 mobile:p-5">
        <header className="mb-5 flex items-start justify-between gap-4">
          <h2 id={titleId} className="m-0 text-xl/normal font-bold">
            의약품 상세보기
          </h2>
          <button
            type="button"
            className="grid size-8 shrink-0 place-items-center rounded-full border-0 bg-surface p-0 text-muted hover:bg-mint hover:text-teal"
            onClick={onClose}
            aria-label="닫기"
          >
            <Icon name="close" />
          </button>
        </header>
        <ProductImage
          imageUrl={shown.imageUrl}
          alt={`${shown.productName} 제품 사진`}
          className="mb-4 h-32 w-full"
        />
        <dl className="m-0">
          {details.map(({ label, value }) => (
            <div
              key={label}
              className="grid grid-cols-[76px_minmax(0,1fr)] gap-4 border-0 border-b border-solid border-soft py-3"
            >
              <dt className="text-muted">{label}</dt>
              <dd className="m-0 wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
        {state.status === "loading" && (
          <p className="mt-4 mb-0 text-sm/[1.8] text-muted" role="status">
            국가별 반입 요약을 불러오는 중이에요.
          </p>
        )}
        {state.status === "error" && (
          <p className="mt-4 mb-0 text-sm/[1.8] text-danger" role="alert">
            {apiFailureMessage(state.failure, detailFailureOverrides)}
          </p>
        )}
        {detail && <DetailSummaries detail={detail} />}
        <button
          type="button"
          className="mt-6 w-full rounded-full border-0 bg-teal px-4 py-[0.8rem] text-base/normal font-semibold text-white hover:bg-[color-mix(in_srgb,var(--color-teal)_90%,black)]"
          onClick={onClose}
        >
          확인
        </button>
      </div>
    </dialog>
  );
}

function DetailSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="mt-5">
      <h4 id={titleId} className="m-0 mb-2 text-sm/normal font-bold text-ink">
        {title}
      </h4>
      {children}
    </section>
  );
}

function CountrySummaryList({
  items,
}: {
  items: (CountrySummary & { description: string })[];
}) {
  return (
    <ul className="m-0 grid list-none gap-2 p-0">
      {items.map((item) => (
        <li
          key={item.countryCode}
          className="rounded-xl border border-solid border-soft px-3 py-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <strong className="text-sm/normal">{item.countryName}</strong>
            <StatusBadge status={item.status} label={item.displayLabel} />
          </div>
          <p className="m-0 mt-1 text-sm/[1.6] text-secondary">
            {item.description}
          </p>
          <EvidenceLinks evidence={item.evidence} />
        </li>
      ))}
    </ul>
  );
}

function DetailSummaries({ detail }: { detail: MedicationDetail }) {
  const { noRestrictionOrConditional, restricted, undetermined } =
    detail.countrySummaries;
  // 최근 업데이트에는 국가 코드만 오므로 국가별 요약의 국가 이름으로 바꿔 보여 준다.
  const countryNames = new Map(
    [...noRestrictionOrConditional, ...restricted, ...undetermined].map(
      ({ countryCode, countryName }) => [countryCode, countryName]
    )
  );
  const groups = [
    {
      title: "확인 범위 내 제한 미발견·조건부",
      items: noRestrictionOrConditional.map(({ summary, ...item }) => ({
        ...item,
        description: summary,
      })),
    },
    {
      title: "제한",
      items: restricted.map(({ reason, ...item }) => ({
        ...item,
        description: reason,
      })),
    },
    {
      title: "판단 보류",
      items: undetermined.map(({ summary, ...item }) => ({
        ...item,
        description: summary,
      })),
    },
  ].filter(({ items }) => items.length > 0);

  return (
    <>
      <h3 className="m-0 mt-6 text-base/normal font-bold">국가별 반입 요약</h3>
      {groups.length === 0 && (
        <p className="m-0 mt-2 text-sm/[1.8] text-muted">
          확인된 국가별 요약이 아직 없어요.
        </p>
      )}
      {groups.map(({ title, items }) => (
        <DetailSection key={title} title={title}>
          <CountrySummaryList items={items} />
        </DetailSection>
      ))}
      {detail.recentUpdates.length > 0 && (
        <DetailSection title="최근 업데이트">
          <ul className="m-0 grid list-none gap-2 p-0">
            {detail.recentUpdates.map((update) => (
              <li
                key={`${update.updatedAt}-${update.countryCode}-${update.sourceUrl}`}
                className="text-sm/[1.6] text-secondary"
              >
                <span className="font-semibold text-ink">
                  {update.updatedAt}
                </span>{" "}
                · {countryNames.get(update.countryCode) ?? update.countryCode} ·{" "}
                {update.summary}{" "}
                <a
                  className="font-semibold text-teal underline-offset-2 hover:underline"
                  href={update.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {update.sourceAuthority ?? "공식 원문"}
                </a>
              </li>
            ))}
          </ul>
        </DetailSection>
      )}
      <p className="m-0 mt-5 text-xs/[1.7] text-muted">
        정책 버전 {detail.policyVersion} · 검토일 {detail.reviewedOn}
        <br />
        {detail.disclaimer}
      </p>
    </>
  );
}

export default MedicationDetailsModal;
