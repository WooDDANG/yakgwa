import { Link } from "react-router";
import { apiFailureMessage } from "../api/failureMessages";
import RunOutcomeBadge from "../components/RunOutcomeBadge/RunOutcomeBadge";
import {
  formatDateTime,
  inputKindLabels,
  stageLabels,
  applyModeBadges,
  targetLabels,
} from "../features/maintenance/format";
import type { MaintenanceRunSummary } from "../features/maintenance/types";
import { useMaintenanceRuns } from "../features/maintenance/useMaintenanceRuns";

const buttonClassName =
  "min-h-10 rounded-full border border-solid border-border bg-white px-4 py-[0.55rem] text-sm/normal font-semibold whitespace-nowrap text-teal hover:border-teal hover:bg-mint";

function RunCard({ run }: { run: MaintenanceRunSummary }) {
  return (
    <li>
      <article
        aria-label={`유지보수 실행 ${run.runId}`}
        className="flex flex-wrap items-center justify-between gap-3 rounded-[17px] border border-solid border-border px-4 py-4"
      >
        <div className="min-w-0 flex-1">
          <h2 className="m-0 truncate text-base/normal font-bold">
            실행 {run.runId}
          </h2>
          <p className="!m-0 text-xs/normal">
            <time dateTime={run.startedAt}>
              {formatDateTime(run.startedAt)}
            </time>
            {" · "}
            {run.inputKind
              ? (inputKindLabels[run.inputKind] ?? run.inputKind)
              : "입력 종류 기록 없음"}
            {" · "}
            {run.target
              ? (targetLabels[run.target] ?? run.target)
              : "대상 기록 없음"}
          </p>
          {run.applyModes.length > 0 && (
            <ul
              className="m-0 mt-1 flex list-none flex-wrap gap-1 p-0"
              aria-label="반영 방식"
            >
              {run.applyModes.map((mode) => (
                <li
                  key={mode}
                  className={`rounded-full px-2 py-0.5 text-xs/normal font-semibold ${applyModeBadges[mode].tone}`}
                >
                  {applyModeBadges[mode].label}
                </li>
              ))}
            </ul>
          )}
          {run.status === "RUNNING" && run.latestStage && (
            <p className="!m-0 text-xs/normal">
              현재 단계 {stageLabels[run.latestStage] ?? run.latestStage}
            </p>
          )}
        </div>
        <RunOutcomeBadge run={run} />
        <Link
          className={`${buttonClassName} no-underline`}
          to={`/maintenance/${encodeURIComponent(run.runId)}`}
          aria-label={`실행 ${run.runId} 상세 보기`}
        >
          상세 보기
        </Link>
      </article>
    </li>
  );
}

function MaintenanceRunsPage() {
  const runs = useMaintenanceRuns();

  return (
    <>
      <h1>규정 유지보수 실행</h1>
      <p>
        AI가 공식 출처를 점검해 규정 변경을 찾고 어떤 결과로 끝났는지 보여 주는
        시연 화면이에요. 누구나 읽을 수 있고, 이 화면에서는 실행을 시작하거나
        승인·반려할 수 없어요.
      </p>
      {runs.status === "loading" && (
        <p role="status">유지보수 실행을 불러오는 중이에요.</p>
      )}
      {runs.status === "error" && (
        <div className="grid justify-items-start gap-3">
          <p className="!m-0 !text-danger" role="alert">
            {apiFailureMessage(runs.failure, {
              unavailable:
                "지금은 유지보수 실행을 불러올 수 없어요. 잠시 후 다시 시도해 주세요.",
              unexpected:
                "유지보수 실행을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
            })}
          </p>
          <button
            type="button"
            className={buttonClassName}
            onClick={runs.retry}
          >
            다시 시도
          </button>
        </div>
      )}
      {runs.status === "success" &&
        (runs.data.runs.length === 0 ? (
          <p>아직 실행한 규정 변경 확인이 없습니다.</p>
        ) : (
          <ul className="m-0 grid list-none gap-3 p-0" aria-label="최근 실행">
            {runs.data.runs.map((run) => (
              <RunCard key={run.runId} run={run} />
            ))}
          </ul>
        ))}
    </>
  );
}

export default MaintenanceRunsPage;
