import { Link, useParams } from "react-router";
import { apiFailureMessage } from "../api/failureMessages";
import { useApiGet } from "../api/useApiGet";
import RunOutcomeBadge from "../components/RunOutcomeBadge/RunOutcomeBadge";
import RunProposal from "../components/RunProposal/RunProposal";
import RunReport from "../components/RunReport/RunReport";
import SourceChecks from "../components/SourceChecks/SourceChecks";
import {
  formatDateTime,
  inputKindLabels,
  isInProgress,
  outcomeDescriptions,
  outcomeOf,
  pollIntervalMs,
  stageLabels,
  targetLabels,
} from "../features/maintenance/format";
import type { MaintenanceRunDetail } from "../features/maintenance/types";

const backLink = (
  <Link className="pill-btn no-underline" to="/maintenance">
    ← 유지보수 실행 목록
  </Link>
);

function RunDetail({ run }: { run: MaintenanceRunDetail }) {
  const outcome = outcomeOf(run);
  const shown = run.sourceChecks.flatMap((source) =>
    source.findings.flatMap((finding) =>
      [finding.previousText, finding.currentText].filter(
        (text): text is string => text !== null
      )
    )
  );
  return (
    <>
      <div className="mb-4">{backLink}</div>
      <h1>{run.title ?? `실행 ${run.runId}`}</h1>
      <p className="flex flex-wrap items-center gap-2 !m-0 !mb-2">
        <RunOutcomeBadge run={run} />
        <span>{outcomeDescriptions[outcome]}</span>
      </p>
      {run.status === "ERROR" && (
        <section aria-label="실행 오류 사유">
          <h2 className="m-0 text-base/normal font-bold">실행 오류 사유</h2>
          <p className="!m-0 !text-danger">
            {run.errorMessage ?? "기록된 사유가 없어요."}
          </p>
        </section>
      )}
      <dl className="my-4 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm/normal">
        {run.title && (
          <>
            <dt className="font-semibold">실행 ID</dt>
            <dd className="m-0">{run.runId}</dd>
          </>
        )}
        <dt className="font-semibold">입력 종류</dt>
        <dd className="m-0">
          {run.inputKind
            ? (inputKindLabels[run.inputKind] ?? run.inputKind)
            : "기록 없음"}
        </dd>
        <dt className="font-semibold">대상</dt>
        <dd className="m-0">
          {run.target ? (targetLabels[run.target] ?? run.target) : "기록 없음"}
        </dd>
        <dt className="font-semibold">시작</dt>
        <dd className="m-0">
          <time dateTime={run.startedAt}>{formatDateTime(run.startedAt)}</time>
        </dd>
        <dt className="font-semibold">종료</dt>
        <dd className="m-0">
          {run.finishedAt ? (
            <time dateTime={run.finishedAt}>
              {formatDateTime(run.finishedAt)}
            </time>
          ) : (
            "아직 끝나지 않았어요"
          )}
        </dd>
      </dl>
      {run.revalidates && (
        <p className="!m-0 mb-3 text-sm/normal">
          이 실행은{" "}
          <Link
            className="font-semibold text-teal"
            to={`/maintenance/${encodeURIComponent(run.revalidates.runId)}`}
          >
            실행 {run.revalidates.runId}
          </Link>
          의 수정안 버전 {run.revalidates.version}을 다시 검증했어요.
        </p>
      )}
      <h2 className="m-0 mb-2 text-base/normal font-bold">진행 기록</h2>
      {run.events.length === 0 ? (
        <p>아직 기록된 단계가 없어요.</p>
      ) : (
        <ol className="m-0 grid list-none gap-2 p-0" aria-label="진행 기록">
          {run.events.map((event) => (
            <li
              key={event.seq}
              className="rounded-[12px] border border-solid border-border px-3 py-2 text-sm/normal"
            >
              <strong>{stageLabels[event.stage] ?? event.stage}</strong>
              <span className="ml-2 text-xs/normal text-muted">
                <time dateTime={event.at}>{formatDateTime(event.at)}</time>
              </span>
              <p className="!m-0">{event.message}</p>
            </li>
          ))}
        </ol>
      )}
      <SourceChecks
        sources={run.sourceChecks}
        overview={run.sourceChecksOverview}
      />
      {(run.status === "QUEUED" || run.status === "RUNNING") && (
        <p role="status">진행 중이에요. 단계가 바뀌면 이 화면이 갱신돼요.</p>
      )}
      {run.proposals.map((proposal) => (
        <RunProposal
          key={proposal.version}
          runId={run.runId}
          proposal={proposal}
          shown={shown}
        />
      ))}
      {(run.report ?? run.reportText) !== null &&
        run.proposals.length === 0 && (
          <section aria-label="변경 보고서" className="mt-6">
            <h2 className="m-0 mb-2 text-base/normal font-bold">변경 보고서</h2>
            <p className="!m-0 mb-2 text-sm/normal">
              수정안은 만들지 않았어요. 아래 보고서에 이유가 남아 있어요.
            </p>
            {run.report ? (
              <RunReport report={run.report} shown={shown} />
            ) : (
              <pre className="m-0 overflow-x-auto rounded-[12px] border border-solid border-border bg-soft p-3 text-xs/normal whitespace-pre-wrap">
                {run.reportText}
              </pre>
            )}
          </section>
        )}
    </>
  );
}

function MaintenanceRunPage() {
  const { runId = "" } = useParams();
  const run = useApiGet<MaintenanceRunDetail>(
    `/maintenance-runs/${encodeURIComponent(runId)}`,
    { intervalMs: pollIntervalMs, while: isInProgress }
  );

  if (run.status === "loading") {
    return <p role="status">유지보수 실행을 불러오는 중이에요.</p>;
  }
  if (run.status === "error") {
    return (
      <div className="grid justify-items-start gap-3">
        <p className="!m-0 !text-danger" role="alert">
          {apiFailureMessage(run.failure, {
            "not-found": "이 유지보수 실행을 찾을 수 없어요.",
            unavailable:
              "지금은 유지보수 실행을 불러올 수 없어요. 잠시 후 다시 시도해 주세요.",
            unexpected:
              "유지보수 실행을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
          })}
        </p>
        <div className="flex gap-2">
          {backLink}
          {run.failure !== "not-found" && (
            <button type="button" className="pill-btn" onClick={run.retry}>
              다시 시도
            </button>
          )}
        </div>
      </div>
    );
  }
  return <RunDetail run={run.data} />;
}

export default MaintenanceRunPage;
