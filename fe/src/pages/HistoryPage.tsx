import { useRef, useState } from "react";
import { classifyApiFailure, deleteResource } from "../api/client";
import { apiFailureMessage } from "../api/failureMessages";
import AssessmentReport from "../components/AssessmentReport/AssessmentReport";
import { HistoryCard } from "../components/History/HistoryCard";
import { HistorySnapshot } from "../components/History/HistorySnapshot";
import {
  historyUnavailable,
  snapshotFailureOverrides,
} from "../components/History/historyMessages";
import type { AssessmentRequest } from "../features/assessment/types";
import { useAssessment } from "../features/assessment/useAssessment";
import { countryName, useCountries } from "../features/countries/useCountries";
import {
  historyItemPath,
  useHistoryList,
} from "../features/history/useHistoryList";
import { fetchHistoryRequest } from "../features/history/historyDetail";

const HISTORY_PAGE_SIZE = 10;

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
        title={`${countryName(countries, result.destination ?? "")} 입국 판정 결과`}
        actions={
          <button type="button" className="pill-btn" onClick={backToList}>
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
            className="pill-btn"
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
                className="pill-btn justify-self-center"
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
