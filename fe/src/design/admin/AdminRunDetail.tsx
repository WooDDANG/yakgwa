import type { ReactNode } from "react";
import { Link } from "react-router";
import { apiUrl } from "../../api/client";
import { apiFailureMessage } from "../../api/failureMessages";
import { useApiGet } from "../../api/useApiGet";
import DiffLines from "../../components/PolicyDiff/DiffLines";
import PolicyDiff from "../../components/PolicyDiff/PolicyDiff";
import {
  formatDateTime,
  inputKindLabels,
  isInProgress,
  isWebUrl,
  outcomeDescriptions,
  outcomeLabels,
  outcomeOf,
  pollIntervalMs,
  stageLabels,
  targetLabels,
} from "../../features/maintenance/format";
import { policyStatusOf } from "../../features/maintenance/adminPolicy";
import type {
  MaintenanceRunDetail,
  ProposalVersion,
} from "../../features/maintenance/types";
import AdminIcon from "./AdminIcon";
import { policyLabels } from "./adminData";
import { StatusPill } from "./AdminPrimitives";
import { DetailRows, DetailSection } from "./PolicyDetailSections";
import { policyTone } from "./policyStatus";

const none = "기록이 없습니다.";
type Row = [string, ReactNode];
const linkClass = "text-pass-midnight underline underline-offset-2";

function RunInformation({ run }: { run: MaintenanceRunDetail }) {
  return (
    <DetailSection title="로그 정보">
      <DetailRows
        rows={[
          ["실행 ID", run.runId],
          ["입력 종류", run.inputKind ? inputKindLabels[run.inputKind] : none],
          ["대상", run.target ? targetLabels[run.target] : none],
          ["시작", formatDateTime(run.startedAt)],
          ["종료", run.finishedAt ? formatDateTime(run.finishedAt) : "진행 중"],
        ]}
      />
    </DetailSection>
  );
}

function RunTimeline({ run }: { run: MaintenanceRunDetail }) {
  return (
    <DetailSection title="진행 기록">
      {run.events.length === 0 ? (
        <p className="m-0 px-4 py-2 text-xs">{none}</p>
      ) : (
        <ol className="m-0 list-none p-0">
          {run.events.map((event, index) => (
            <li
              key={event.seq}
              className="grid grid-cols-[24px_180px_minmax(0,1fr)] border-0 border-b border-solid border-[#d8dce2] text-xs last:border-b-0 mobile:grid-cols-[24px_minmax(0,1fr)]"
            >
              <span className="flex items-center justify-center border-0 border-r border-solid border-[#d8dce2] bg-pass-bg">
                {index + 1}
              </span>
              <div className="border-0 border-r border-solid border-[#d8dce2] px-4 py-1">
                <strong>{stageLabels[event.stage] ?? event.stage}</strong>
                <p className="mt-1 mb-0 text-[10px] text-pass-slate">
                  <time dateTime={event.at}>{formatDateTime(event.at)}</time>
                </p>
              </div>
              <p className="m-0 flex items-center px-4 py-2 leading-[1.7] mobile:col-start-2">
                {event.message}
              </p>
            </li>
          ))}
        </ol>
      )}
    </DetailSection>
  );
}

function ChangeDetails({ run }: { run: MaintenanceRunDetail }) {
  const findings = run.sourceChecks.flatMap((source) =>
    source.findings.map((finding) => ({ source, finding }))
  );
  return (
    <DetailSection title="변경 내용">
      <p className="m-0 border-0 border-b border-solid border-[#d8dce2] px-4 py-1 text-xs/[1.8]">
        {run.sourceChecksOverview ?? "점검한 공식 출처 기록이 없습니다."}
      </p>
      {findings.map(({ source, finding }, index) => {
        const rows: Row[] = [
          [
            "버전",
            <>
              <strong>
                {source.versionLabel}
                <br />
                {source.authority ?? source.sourceId} {source.sourceId}
              </strong>
              {source.summary && (
                <>
                  <br />
                  {source.summary}
                </>
              )}
            </>,
          ],
          [
            "판단",
            [
              finding.meaningChanged === null
                ? "사람 확인 필요"
                : finding.meaningChanged
                  ? "AI 판단: 규정의 뜻이 바뀜"
                  : "AI 판단: 뜻은 그대로",
              finding.applyModeLabel,
            ]
              .filter(Boolean)
              .join(" · "),
          ],
          [
            `변경 (${finding.locator ?? "위치 모름"})`,
            <DiffLines
              key="diff"
              before={finding.previousText}
              after={finding.currentTextKo ?? finding.currentText}
            />,
          ],
        ];
        if (finding.reason) rows.push(["이유", finding.reason]);
        return <DetailRows key={index} rows={rows} />;
      })}
    </DetailSection>
  );
}

function Proposal({
  runId,
  proposal,
}: {
  runId: string;
  proposal: ProposalVersion;
}) {
  return (
    <DetailRows
      rows={[
        ["수정안 버전", String(proposal.version)],
        ["기준 커밋", proposal.baselineCommitSha.slice(0, 12)],
        [
          "승인 가능 여부",
          proposal.approvable ? (
            "서버가 승인 가능으로 표시한 수정안입니다. 승인·반려는 아직 이 화면에서 지원하지 않습니다."
          ) : (
            <>
              <strong>승인할 수 없는 수정안입니다.</strong>
              <br />
              {proposal.notApprovable.join(", ") || none}
            </>
          ),
        ],
        [
          "공식 근거",
          proposal.evidence.length === 0
            ? "기록된 근거 문장이 없습니다."
            : proposal.evidence.map((evidence, index) => (
                <p key={index} className="m-0 mb-2 last:mb-0">
                  변경 {evidence.changeId}
                  <br />◆ {evidence.excerpt}
                  <br />
                  출처 {evidence.sourceId} · 위치{" "}
                  {evidence.locator ?? "알 수 없음"}
                  {evidence.sourceUrl && isWebUrl(evidence.sourceUrl) && (
                    <>
                      <br />
                      <a
                        href={evidence.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={linkClass}
                      >
                        공식 출처 열기
                      </a>
                    </>
                  )}
                  {evidence.snapshotSha256 && (
                    <>
                      <br />
                      <a
                        href={apiUrl(
                          `/maintenance-runs/${encodeURIComponent(runId)}/snapshots/${evidence.snapshotSha256}`
                        )}
                        target="_blank"
                        rel="noreferrer"
                        className={linkClass}
                      >
                        공식 출처 원문 스냅샷 보기
                      </a>
                    </>
                  )}
                </p>
              )),
        ],
        [
          "정책 diff",
          proposal.report?.policyDiff ? (
            <PolicyDiff files={proposal.report.policyDiff} />
          ) : proposal.patchText.trim() === "" ? (
            "바뀐 파일이 없습니다."
          ) : (
            <pre className="m-0 max-h-96 overflow-auto text-[11px] whitespace-pre-wrap">
              {proposal.patchText}
            </pre>
          ),
        ],
        [
          "대표 입력 변경 전후 판정",
          proposal.impact.length === 0
            ? "기록된 대표 입력이 없습니다."
            : proposal.impact.map((item) => (
                <p key={item.id} className="m-0">
                  {item.label}: {item.before ?? "없음"} → {item.after ?? "없음"}
                </p>
              )),
        ],
        [
          "검증 시도",
          proposal.validationAttempts.length === 0
            ? "기록된 검증 시도가 없습니다."
            : proposal.validationAttempts.map((attempt, index) => (
                <p key={index} className="m-0">
                  {attempt.kind} ·{" "}
                  {attempt.passed === null
                    ? "결과 없음"
                    : attempt.passed
                      ? "통과"
                      : "실패"}
                  {attempt.delta ? ` · ${attempt.delta}` : ""}
                </p>
              )),
        ],
      ]}
    />
  );
}

function ChangeReport({ run }: { run: MaintenanceRunDetail }) {
  const last = run.proposals.at(-1);
  const report = run.report ?? last?.report ?? null;
  const text = run.reportText ?? last?.reportText ?? null;
  const rows: Row[] = report
    ? [
        ["제목", report.title],
        ["요약", report.summary],
        ...report.changes.map((change, index): Row => [
          `변경 ${index + 1}`,
          <>
            {change.id} · {change.status} · {change.route}
            <br />
            이전 {change.previous ?? "(없음)"}
            <br />
            현재 {change.current ?? "(없음)"}
            {change.logicType?.nameKo && (
              <>
                <br />
                로직 유형 {change.logicType.nameKo}
              </>
            )}
            {change.reason && (
              <>
                <br />
                {change.reason}
              </>
            )}
          </>,
        ]),
        ...(report.humanChecks.length
          ? [["사람이 볼 것", report.humanChecks.join(" / ")] as Row]
          : []),
        ["다음 단계", report.nextStep],
      ]
    : [];
  return (
    <DetailSection title="변경 보고서">
      {report ? (
        <DetailRows rows={rows} />
      ) : text ? (
        <pre className="m-0 overflow-x-auto px-4 py-2 text-xs whitespace-pre-wrap">
          {text}
        </pre>
      ) : (
        <p className="m-0 px-4 py-2 text-xs">{none}</p>
      )}
    </DetailSection>
  );
}

/** 예시 정책 기록이 아닌 실제 유지보수 실행(`/admin/policies/:runId`)의 상세. 읽기 전용이다. */
export default function AdminRunDetail({ runId }: { runId: string }) {
  const state = useApiGet<MaintenanceRunDetail>(
    `/maintenance-runs/${encodeURIComponent(runId)}`,
    { intervalMs: pollIntervalMs, while: isInProgress }
  );
  if (state.status === "loading")
    return <p role="status">유지보수 실행을 불러오는 중입니다.</p>;
  if (state.status === "error")
    return (
      <div className="py-20 text-center">
        <h1 className="text-2xl">
          {apiFailureMessage(state.failure, {
            "not-found": "정책 기록을 찾을 수 없습니다.",
            unavailable: "지금은 정책 기록을 불러올 수 없습니다.",
            unexpected: "정책 기록을 불러오지 못했습니다.",
          })}
        </h1>
        <Link to="/admin/policies" className="text-pass-midnight">
          정책 판단 목록으로 돌아가기
        </Link>
      </div>
    );
  const run = state.data;
  const status = policyStatusOf(run);
  const outcome = outcomeOf(run);
  return (
    <>
      <div className="mb-7 flex min-h-10 flex-wrap items-center justify-between gap-5">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/admin/policies"
            aria-label="정책 판단 목록으로 돌아가기"
            className="flex size-7 shrink-0 items-center justify-center text-pass-navy"
          >
            <AdminIcon name="arrow" size={26} className="rotate-180" />
          </Link>
          <h1 className="m-0 text-2xl font-bold mobile:text-lg">
            {run.title ?? run.runId}
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-4">
          {status && (
            <StatusPill tone={policyTone(status)}>
              {policyLabels[status]}
            </StatusPill>
          )}
          <span className="text-xs text-pass-slate">
            승인·반려는 아직 지원하지 않습니다.
          </span>
        </div>
      </div>
      <div className="min-w-0 rounded-2xl border border-solid border-pass-line p-5 mobile:p-3">
        <h2 className="mt-1 mb-2 text-center text-xl font-bold mobile:text-base">
          {outcomeLabels[outcome]}
        </h2>
        <p className="mt-0 mb-6 text-center text-xs text-pass-slate">
          {outcomeDescriptions[outcome]}
        </p>
        <div className="flex flex-col gap-4">
          <RunInformation run={run} />
          <RunTimeline run={run} />
          <ChangeDetails run={run} />
          {run.proposals.length > 0 && (
            <DetailSection title="수정안">
              {run.proposals.map((proposal) => (
                <Proposal
                  key={proposal.version}
                  runId={run.runId}
                  proposal={proposal}
                />
              ))}
            </DetailSection>
          )}
          <ChangeReport run={run} />
        </div>
      </div>
    </>
  );
}
