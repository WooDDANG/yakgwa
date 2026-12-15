import { apiFailureMessage } from "../../api/failureMessages";
import { useApiGet } from "../../api/useApiGet";
import AssessmentReport from "../AssessmentReport/AssessmentReport";
import type { AssessmentRequest } from "../../features/assessment/types";
import {
  countryName,
  type Countries,
} from "../../features/countries/useCountries";
import { historyItemPath } from "../../features/history/useHistoryList";
import {
  historyRequest,
  type HistoryDetail,
} from "../../features/history/historyDetail";
import { AssessedAt } from "./AssessedAt";
import { snapshotFailureOverrides } from "./historyMessages";

export type HistorySnapshotProps = {
  historyId: string;
  countries: Countries;
  /** 재조회 판정이 실패했을 때의 안내 문구 */
  reassessError: string | null;
  reassessing: boolean;
  onBack: () => void;
  onReassess: (request: AssessmentRequest) => void;
};

// 조회 당시 저장한 판정 결과(스냅샷)를 결과 화면과 같은 형태로 보여 준다.
export function HistorySnapshot({
  historyId,
  countries,
  reassessError,
  reassessing,
  onBack,
  onReassess,
}: HistorySnapshotProps) {
  const snapshot = useApiGet<HistoryDetail>(historyItemPath(historyId));
  const backButton = (
    <button type="button" className="pill-btn" onClick={onBack}>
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
      title={`${countryName(countries, result.destination ?? "")} 입국 판정 결과`}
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
              className="pill-btn"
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
