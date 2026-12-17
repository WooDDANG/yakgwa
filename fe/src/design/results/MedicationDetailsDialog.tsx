import { useState, type ReactNode } from "react";
import DesignModal from "../components/DesignModal";
import type { DemoMedication } from "../model/types";
import MedicationIllustration from "./MedicationIllustration";
import { useApiGet } from "../../api/useApiGet";
import { apiFailureMessage } from "../../api/failureMessages";
import { formatStrength } from "../../features/medication-search/format";
import { medicationOf } from "../model/catalog";
import type { MedicationDetails } from "./medicationDetails";
import ResultDialogFooter from "./ResultDialogFooter";
import { startIngredientDrag } from "./startIngredientDrag";

function MedicationField({
  label,
  children,
  className = "",
  draggableIngredients = false,
}: {
  label: string;
  children: ReactNode;
  className?: string;
  draggableIngredients?: boolean;
}) {
  return (
    <div
      onPointerDown={draggableIngredients ? startIngredientDrag : undefined}
      className={`flex min-w-0 items-start gap-2 px-4 py-3 ${className} ${draggableIngredients ? "mobile:cursor-grab mobile:active:cursor-grabbing" : ""}`}
    >
      <dt className="shrink-0 text-[11px]/5 font-bold tracking-[0.5px] text-pass-title mobile:text-xs">
        {label}
      </dt>
      <dd className="m-0 min-w-0 flex-1 text-xs/5 break-keep [overflow-wrap:anywhere] mobile:text-sm">
        {children}
      </dd>
    </div>
  );
}

export default function MedicationDetailsDialog({
  medication,
  onClose,
  singleMobileScroll = false,
}: {
  medication: DemoMedication;
  onClose: () => void;
  singleMobileScroll?: boolean;
}) {
  const state = useApiGet<MedicationDetails>(
    "/medications/" + encodeURIComponent(medication.id)
  );
  const detail = state.status === "success" ? state.data : null;
  const shown = detail ?? medicationOf(medication.id);
  const imageUrl =
    detail?.imageUrl ?? shown?.imageUrl ?? medication.imageUrl ?? null;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const showPhoto = Boolean(imageUrl && failedUrl !== imageUrl);
  const photoLoaded = Boolean(showPhoto && loadedUrl === imageUrl);
  const noteClassName = `text-xs/5 text-pass-muted ${singleMobileScroll ? "mobile:[overflow-wrap:anywhere]" : ""}`;
  const ingredients =
    shown?.strengths.map(formatStrength) ??
    (medication.ingredient ? [medication.ingredient] : []);
  const classification =
    detail?.medicationClass === "OTC"
      ? "일반의약품"
      : detail?.medicationClass === "PRESCRIPTION"
        ? "전문의약품"
        : "정보 미제공";

  return (
    <DesignModal
      title="약품 상세 정보"
      appearance="result"
      wide
      onClose={onClose}
      footer={(close) => (
        <ResultDialogFooter
          onClose={close}
          onRetry={state.status === "error" ? state.retry : undefined}
        />
      )}
    >
      <>
        <div className="grid min-h-[260px] grid-cols-[200px_minmax(0,1fr)] overflow-hidden rounded-2xl border border-solid border-pass-line bg-pass-panel mobile:grid-cols-1">
          <div className="relative grid min-h-[260px] place-items-center border-0 border-r border-solid border-pass-line mobile:min-h-[130px] mobile:border-r-0 mobile:border-b">
            <MedicationIllustration
              status={medication.status}
              className={`col-start-1 row-start-1 z-0 h-[100px] w-[130px] transition-opacity duration-200 motion-reduce:transition-none ${photoLoaded ? "opacity-0" : "opacity-100"}`}
            />
            {showPhoto && imageUrl && (
              <img
                src={imageUrl}
                alt={medication.name + " 제품 사진"}
                ref={(node) => {
                  if (
                    node?.complete &&
                    node.naturalWidth > 0 &&
                    loadedUrl !== imageUrl
                  ) {
                    setLoadedUrl(imageUrl);
                  }
                }}
                onLoad={() => setLoadedUrl(imageUrl)}
                onError={() => setFailedUrl(imageUrl)}
                className={`col-start-1 row-start-1 z-10 max-h-[180px] w-[160px] max-w-full object-contain transition-opacity duration-200 motion-reduce:transition-none ${photoLoaded ? "opacity-100" : "opacity-0"}`}
              />
            )}
          </div>
          <dl className="m-0 min-w-0">
            <MedicationField
              label="품목명"
              className="border-0 border-b border-solid border-pass-line font-bold"
            >
              {medication.name}
            </MedicationField>
            <div className="grid grid-cols-2 border-0 border-b border-solid border-pass-line mobile:grid-cols-1">
              <MedicationField label="구분">{classification}</MedicationField>
              <MedicationField
                label="제형"
                className="border-0 border-l border-solid border-pass-line mobile:border-l-0 mobile:border-t"
              >
                {shown?.dosageForm || "정보 미제공"}
              </MedicationField>
            </div>
            <MedicationField
              label="제조사"
              className="border-0 border-b border-solid border-pass-line"
            >
              {shown?.manufacturer || "정보 미제공"}
            </MedicationField>
            <MedicationField
              label="주성분명 (함량)"
              draggableIngredients={singleMobileScroll}
              className="mobile:flex-col mobile:items-stretch mobile:gap-1"
            >
              <ul
                aria-label="주성분명 및 함량"
                tabIndex={0}
                className={`m-0 h-[116px] list-none space-y-1 overflow-y-auto overscroll-contain p-0 pr-1 [scrollbar-width:thin] focus-visible:outline-2 focus-visible:outline-pass-blue ${singleMobileScroll ? "mobile:h-auto mobile:overflow-visible mobile:overscroll-auto" : ""}`}
              >
                {ingredients.length ? (
                  ingredients.map((ingredient, index) => (
                    <li key={index}>{ingredient}</li>
                  ))
                ) : (
                  <li>정보 미제공</li>
                )}
              </ul>
            </MedicationField>
          </dl>
        </div>
        {state.status === "loading" && (
          <p role="status" className="text-xs/5 text-pass-muted">
            약품 상세 정보를 불러오는 중이에요.
          </p>
        )}
        {state.status === "error" && (
          <div className="mt-3 text-xs/5 text-pass-alert">
            <p role="alert">
              {apiFailureMessage(state.failure, {
                "not-found": "이 의약품의 상세 정보를 찾을 수 없어요.",
                unexpected:
                  "상세 정보를 불러오지 못했어요. 다시 시도해 주세요.",
              })}
            </p>
          </div>
        )}
        {detail?.approvedDosage && (
          <p className={noteClassName}>허가 용법: {detail.approvedDosage}</p>
        )}
      </>
    </DesignModal>
  );
}
