import { useRef, useState } from "react";
import { classifyApiFailure, deleteResource } from "../api/client";
import { apiFailureMessage } from "../api/failureMessages";
import { useApiGet } from "../api/useApiGet";
import AssessmentReport from "../components/AssessmentReport/AssessmentReport";
import ProductImage from "../components/ProductImage/ProductImage";
import StatusBadge from "../components/StatusBadge/StatusBadge";
import type { AssessmentRequest } from "../features/assessment/types";
import { useAssessment } from "../features/assessment/useAssessment";
import { countryName, useCountries } from "../features/countries/useCountries";
import type { Countries } from "../features/countries/useCountries";
import { assessmentTitle } from "../features/assessment/format";
import {
  historyItemPath,
  useHistoryList,
} from "../features/history/useHistoryList";
import type { HistorySummary } from "../features/history/useHistoryList";
import {
  fetchHistoryRequest,
  historyRequest,
  type HistoryDetail,
} from "../features/history/historyDetail";

const HISTORY_PAGE_SIZE = 10;

const buttonClassName =
  "min-h-10 rounded-full border border-solid border-border bg-white px-4 py-[0.55rem] text-sm/normal font-semibold whitespace-nowrap text-teal hover:border-teal hover:bg-mint disabled:cursor-not-allowed disabled:opacity-50";

const assessedAtFormat = new Intl.DateTimeFormat("ko-KR", {
  dateStyle: "medium",
  timeStyle: "short",
});

function AssessedAt({ value }: { value: string }) {
  return (
    <time dateTime={value}>{assessedAtFormat.format(new Date(value))}</time>
  );
}

type HistoryCardProps = {
  history: HistorySummary;
  countries: Countries;
  reassessing: boolean;
  onDetails: () => void;
  onReassess: () => void;
  onDelete: () => Promise<void>;
};

const dangerButtonClassName =
  "min-h-10 rounded-full border-0 bg-danger-bg px-4 py-[0.55rem] text-sm/normal font-semibold whitespace-nowrap text-danger hover:bg-[color-mix(in_srgb,var(--color-danger-bg)_90%,var(--color-danger))] disabled:cursor-not-allowed disabled:opacity-50";

// 실수로 지우지 않도록 삭제 버튼을 누르면 카드 안에서 한 번 더 확인한다.
function DeleteControl({ onDelete }: { onDelete: () => Promise<void> }) {
  const [step, setStep] = useState<"idle" | "confirming" | "deleting">("idle");

  if (step === "idle") {
    return (
      <button
        type="button"
        className={dangerButtonClassName}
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
        className={dangerButtonClassName}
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
        className={buttonClassName}
        disabled={step === "deleting"}
        onClick={() => setStep("idle")}
      >
        취소
      </button>
    </div>
  );
}

function HistoryCard({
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
          <button type="button" className={buttonClassName} onClick={onDetails}>
            상세보기
          </button>
          <button
            type="button"
            className={buttonClassName}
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

// 조회 기록 저장소를 쓸 수 없을 때(503 ASSESSMENT_HISTORY_UNAVAILABLE)의 안내
const historyUnavailable =
  "지금은 조회 기록을 불러올 수 없어요. 잠시 후 다시 시도해 주세요.";

const snapshotFailureOverrides = {
  "not-found": "이 조회 기록을 찾을 수 없어요. 이미 삭제되었을 수 있어요.",
  "invalid-request":
    "이 조회 기록을 찾을 수 없어요. 이미 삭제되었을 수 있어요.",
  unavailable: historyUnavailable,
  unexpected: "조회 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
};

type HistorySnapshotProps = {
  historyId: string;
  countries: Countries;
  /** 재조회 판정이 실패했을 때의 안내 문구 */
  reassessError: string | null;
  reassessing: boolean;
  onBack: () => void;
  onReassess: (request: AssessmentRequest) => void;
};

// 조회 당시 저장한 판정 결과(스냅샷)를 결과 화면과 같은 형태로 보여 준다.
function HistorySnapshot({
  historyId,
  countries,
  reassessError,
  reassessing,
  onBack,
  onReassess,
}: HistorySnapshotProps) {
  const snapshot = useApiGet<HistoryDetail>(historyItemPath(historyId));
  const backButton = (
    <button type="button" className={buttonClassName} onClick={onBack}>
      기록 목록으로
    </button>
  );

  if (snapshot.status === "loading") {
    return <p role="status">조회 기록을 불러오는 중이에요.</p>;
  }
  if (snapshot.status === "error") {
    return (
      <>
        <p className="!text-danger" role="alert">
          {apiFailureMessage(snapshot.failure, snapshotFailureOverrides)}
        </p>
        {backButton}
      </>
    );
  }

  const result = snapshot.data;
  return (
    <AssessmentReport
      result={result}
      title={assessmentTitle(countries, result.destination ?? "")}
      description={
        <p className="!m-0 !mt-1 text-sm/normal">
          {result.assessedAt && (
            <>
              <AssessedAt value={result.assessedAt} />에{" "}
            </>
          )}
          조회 당시의 판정 스냅샷이에요. 정책 버전 {result.policyVersion}{" "}
          기준이에요.
        </p>
      }
      actions={
        <div className="grid gap-3">
          {reassessError && (
            <p className="!m-0 !text-danger" role="alert">
              {reassessError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {backButton}
            <button
              type="button"
              className={buttonClassName}
              disabled={reassessing}
              onClick={() => onReassess(historyRequest(result))}
            >
              {reassessing ? "조회 중" : "재조회"}
            </button>
          </div>
        </div>
      }
    />
  );
}

function HistoryPage() {
  const countries = useCountries();
  const history = useHistoryList(HISTORY_PAGE_SIZE);
  const assessment = useAssessment();
  const [openHistoryId, setOpenHistoryId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  // 카드 재조회는 기록 상세를 먼저 불러오므로, 그동안에도 재조회를 막는다.
  const [loadingHistory, setLoadingHistory] = useState(false);
  const loadingHistoryRef = useRef(false);
  const reassessing = assessment.state.status === "pending" || loadingHistory;

  // 재조회는 당시 목적지·약·수량·단위로 최신 정책 버전 기준 판정을 다시 받는다.
  function reassess({ destination, medications }: AssessmentRequest) {
    void assessment.assess(destination, medications).then((result) => {
      if (result) setOpenHistoryId(null);
    });
  }

  // 목록 카드에는 요약만 있어, 상세에서 당시 요청 입력을 불러와 재조회한다.
  async function reassessHistory(historyId: string) {
    if (loadingHistoryRef.current) return;
    loadingHistoryRef.current = true;
    setLoadingHistory(true);
    setNotice("");
    try {
      reassess(await fetchHistoryRequest(historyId));
    } catch (error) {
      // 사라진 기록이 남지 않도록 안내하고 서버의 최신 목록으로 맞춘다.
      setNotice(
        apiFailureMessage(classifyApiFailure(error), snapshotFailureOverrides)
      );
      await history.reload();
    } finally {
      loadingHistoryRef.current = false;
      setLoadingHistory(false);
    }
  }

  async function deleteHistory(historyId: string) {
    setNotice("");
    try {
      await deleteResource(historyItemPath(historyId));
      history.removeFromList(historyId);
    } catch (error) {
      // 이미 없는 기록이거나 결과를 알 수 없으면 서버의 최신 목록으로 맞춘다.
      const failure = classifyApiFailure(error);
      setNotice(
        failure === "not-found"
          ? "이미 삭제된 기록이에요. 목록을 새로 불러왔어요."
          : `${apiFailureMessage(failure, {
              unavailable: historyUnavailable,
              unexpected: "기록을 삭제하지 못했어요.",
            })} 목록을 새로 불러왔어요.`
      );
      await history.reload();
    }
  }

  function backToList() {
    assessment.dismiss();
    setOpenHistoryId(null);
    void history.reload();
  }

  if (assessment.state.status === "success") {
    const { result } = assessment.state;
    return (
      <AssessmentReport
        result={result}
        title={assessmentTitle(countries, result.destination ?? "")}
        actions={
          <button
            type="button"
            className={buttonClassName}
            onClick={backToList}
          >
            기록 목록으로
          </button>
        }
      />
    );
  }

  if (openHistoryId) {
    return (
      <HistorySnapshot
        historyId={openHistoryId}
        countries={countries}
        reassessError={
          assessment.state.status === "error" ? assessment.state.message : null
        }
        reassessing={reassessing}
        onBack={backToList}
        onReassess={reassess}
      />
    );
  }

  const { list } = history;
  return (
    <>
      <h1>기록</h1>
      {notice && (
        <p className="!text-danger" role="alert">
          {notice}
        </p>
      )}
      {assessment.state.status === "error" && (
        <p className="!text-danger" role="alert">
          {assessment.state.message}
        </p>
      )}
      {list.status === "loading" && (
        <p role="status">조회 기록을 불러오는 중이에요.</p>
      )}
      {list.status === "error" && (
        <>
          <p className="!text-danger" role="alert">
            {apiFailureMessage(list.failure, {
              unavailable: historyUnavailable,
              unexpected: "조회 기록을 불러오지 못했어요.",
            })}
          </p>
          <button
            type="button"
            className={buttonClassName}
            onClick={() => void history.reload()}
          >
            다시 시도
          </button>
        </>
      )}
      {list.status === "success" &&
        // 불러온 기록을 모두 지워도 다음 커서가 있으면 남은 기록이 있으므로 더 보기를 둔다.
        (list.histories.length === 0 && !list.nextCursor ? (
          <p>아직 조회 기록이 없어요.</p>
        ) : (
          <div className="grid gap-3">
            {list.histories.map((item) => (
              <HistoryCard
                key={item.historyId}
                history={item}
                countries={countries}
                reassessing={reassessing}
                onDetails={() => {
                  // 목록에서 난 재조회 실패 안내를 스냅샷 화면으로 가져가지 않는다.
                  assessment.dismiss();
                  setOpenHistoryId(item.historyId);
                }}
                onReassess={() => void reassessHistory(item.historyId)}
                onDelete={() => deleteHistory(item.historyId)}
              />
            ))}
            {list.loadMoreFailure && (
              <p className="!text-danger" role="alert">
                {apiFailureMessage(list.loadMoreFailure, {
                  unavailable: historyUnavailable,
                  unexpected: "다음 기록을 불러오지 못했어요.",
                })}
              </p>
            )}
            {list.nextCursor && (
              <button
                type="button"
                className={`${buttonClassName} justify-self-center`}
                disabled={list.loadingMore}
                onClick={() => void history.loadMore()}
              >
                {list.loadingMore ? "불러오는 중" : "더 보기"}
              </button>
            )}
          </div>
        ))}
    </>
  );
}

export default HistoryPage;
