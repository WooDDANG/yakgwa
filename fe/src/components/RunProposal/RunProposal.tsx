import { Link } from "react-router";
import { apiUrl } from "../../api/client";
import PolicyDiff from "../PolicyDiff/PolicyDiff";
import RunReport from "../RunReport/RunReport";
import {
  decisionLabel,
  formatDateTime,
  isWebUrl,
  notApprovableLabels,
  validationKindLabels,
} from "../../features/maintenance/format";
import type {
  ProposalEvidence,
  ProposalVersion,
  ValidationAttempt,
} from "../../features/maintenance/types";

const sectionHeading = "m-0 mb-2 text-sm/normal font-bold";
const box =
  "m-0 overflow-x-auto rounded-[12px] border border-solid border-border bg-soft p-3 text-xs/normal whitespace-pre-wrap";

function EvidenceItem({
  runId,
  evidence,
}: {
  runId: string;
  evidence: ProposalEvidence;
}) {
  return (
    <div className="rounded-[12px] border border-solid border-border px-3 py-2 text-sm/normal">
      <blockquote className="m-0 border-0 border-l-4 border-solid border-teal pl-3">
        {evidence.excerpt}
      </blockquote>
      <p className="!m-0 mt-1 text-xs/normal text-muted">
        출처 {evidence.sourceId}
        {" · "}
        위치 {evidence.locator ?? "알 수 없음"}
      </p>
      <p className="!m-0 flex flex-wrap gap-3 text-xs/normal">
        {evidence.sourceUrl &&
          (isWebUrl(evidence.sourceUrl) ? (
            <a
              className="font-semibold text-teal underline-offset-2 hover:underline"
              href={evidence.sourceUrl}
              target="_blank"
              rel="noreferrer"
            >
              공식 출처 열기
            </a>
          ) : (
            <span>{evidence.sourceUrl}</span>
          ))}
        {evidence.snapshotSha256 && (
          <a
            className="font-semibold text-teal underline-offset-2 hover:underline"
            href={apiUrl(
              `/maintenance-runs/${encodeURIComponent(runId)}/snapshots/${evidence.snapshotSha256}`
            )}
            target="_blank"
            rel="noreferrer"
          >
            원문 스냅샷 보기
          </a>
        )}
      </p>
    </div>
  );
}

function attemptTitle(attempt: ValidationAttempt) {
  const parts = [validationKindLabels[attempt.kind] ?? attempt.kind];
  if (attempt.delta) parts.push(`변경 ${attempt.delta}`);
  if (attempt.attempt) parts.push(`${attempt.attempt}번째`);
  return parts.join(" · ");
}

function passedLabel(passed: boolean | null) {
  if (passed === true) return { mark: "✓", text: "통과" };
  if (passed === false) return { mark: "✕", text: "실패" };
  return { mark: "?", text: "결과 없음" };
}

/**
 * 수정안 버전 하나의 근거·정책 diff·변경 전후 판정·검증 시도·독립 정답 결과.
 * 읽기만 하며 승인·반려 동작은 없다(관리자 검토는 #142).
 */
function RunProposal({
  runId,
  proposal,
  shown,
}: {
  runId: string;
  proposal: ProposalVersion;
  /** 출처 점검에 이미 보인 원문 문장 */
  shown: string[];
}) {
  const label = `수정안 버전 ${proposal.version}`;
  const changeTitles = new Map(
    proposal.changes.map((change) => [change.id, change])
  );
  return (
    <section aria-label={label} className="mt-6 grid gap-5">
      <div>
        <h2 className="m-0 text-base/normal font-bold">{label}</h2>
        <p className="!m-0 text-xs/normal text-muted">
          기준 커밋 {proposal.baselineCommitSha.slice(0, 12)}
        </p>
        {proposal.revalidatedByRunIds.length > 0 && (
          <p className="!m-0 text-sm/normal">
            이 수정안을 다시 검증한 실행:{" "}
            {proposal.revalidatedByRunIds.map((id, index) => (
              <span key={id}>
                {index > 0 && ", "}
                <Link
                  className="font-semibold text-teal"
                  to={`/maintenance/${encodeURIComponent(id)}`}
                >
                  {id}
                </Link>
              </span>
            ))}
          </p>
        )}
      </div>

      <div role="group" aria-label={`${label} 승인 가능 여부`}>
        <h3 className={sectionHeading}>승인 가능 여부</h3>
        {proposal.approvable ? (
          <p className="!m-0 text-sm/normal">
            AI가 이 수정안을 승인 가능으로 표시했어요.
          </p>
        ) : (
          <>
            <p className="!m-0 text-sm/normal font-semibold">
              승인할 수 없는 수정안이에요.
            </p>
            <ul className="m-0 mt-1 grid list-none gap-1 p-0 text-sm/normal">
              {proposal.notApprovable.map((code) => (
                <li key={code}>
                  {Object.hasOwn(notApprovableLabels, code)
                    ? notApprovableLabels[code]
                    : code}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="!m-0 mt-1 text-xs/normal text-muted">
          이 화면은 읽기 전용이에요. 승인과 반려는 하지 않아요.
        </p>
      </div>

      <div>
        <h3 className={sectionHeading}>공식 근거</h3>
        {proposal.evidence.length === 0 ? (
          <p className="!m-0 text-sm/normal">기록된 근거 문장이 없어요.</p>
        ) : (
          <ul
            className="m-0 grid list-none gap-2 p-0"
            aria-label={`${label} 근거 문장`}
          >
            {proposal.evidence.map((evidence, index) => (
              <li key={index}>
                <p className="!m-0 mb-1 text-xs/normal font-semibold">
                  변경 {evidence.changeId}
                  {changeTitles.get(evidence.changeId)?.summaryKo
                    ? `: ${changeTitles.get(evidence.changeId)?.summaryKo}`
                    : ""}
                </p>
                <EvidenceItem runId={runId} evidence={evidence} />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className={sectionHeading}>정책 diff</h3>
        {proposal.report?.policyDiff ? (
          <PolicyDiff files={proposal.report.policyDiff} />
        ) : proposal.patchText.trim() === "" ? (
          <p className="!m-0 text-sm/normal">바뀐 파일이 없어요.</p>
        ) : (
          <pre
            className={`${box} max-h-96 overflow-y-auto`}
            aria-label={`${label} 정책 diff`}
          >
            {proposal.patchText}
          </pre>
        )}
      </div>

      <div>
        <h3 className={sectionHeading}>대표 입력의 변경 전후 판정</h3>
        {proposal.impact.length === 0 ? (
          <p className="!m-0 text-sm/normal">기록된 대표 입력이 없어요.</p>
        ) : (
          <table
            className="w-full border-collapse text-left text-sm/normal"
            aria-label={`${label} 변경 전후 판정`}
          >
            <thead>
              <tr>
                <th className="p-1">대표 입력</th>
                <th className="p-1">변경 전</th>
                <th className="p-1">변경 후</th>
                <th className="p-1">변화</th>
              </tr>
            </thead>
            <tbody>
              {proposal.impact.map((row) => (
                <tr
                  key={row.id}
                  className="border-0 border-t border-solid border-border"
                >
                  <td className="p-1">{row.label}</td>
                  <td className="p-1">{decisionLabel(row.before)}</td>
                  <td className="p-1">{decisionLabel(row.after)}</td>
                  <td className="p-1">
                    {row.looser
                      ? "판정이 완화됨(승인 전에 꼭 확인)"
                      : row.changed
                        ? "바뀜"
                        : "그대로"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div>
        <h3 className={sectionHeading}>검증 시도</h3>
        {proposal.validationAttempts.length === 0 ? (
          <p className="!m-0 text-sm/normal">기록된 검증 시도가 없어요.</p>
        ) : (
          <ol
            className="m-0 grid list-none gap-1 p-0 text-sm/normal"
            aria-label={`${label} 검증 시도`}
          >
            {proposal.validationAttempts.map((attempt, index) => {
              const result = passedLabel(attempt.passed);
              return (
                <li key={index}>
                  <span aria-hidden="true">{result.mark} </span>
                  <strong>{attemptTitle(attempt)}</strong>: {result.text}
                  <span className="ml-2 text-xs/normal text-muted">
                    <time dateTime={attempt.startedAt}>
                      {formatDateTime(attempt.startedAt)}
                    </time>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
        {proposal.groundTruth && (
          <div
            className="mt-2"
            role="group"
            aria-label={`${label} 독립 정답 결과`}
          >
            <p className="!m-0 text-sm/normal font-semibold">
              독립 정답 결과: {proposal.groundTruth.total}건 중{" "}
              {proposal.groundTruth.failed}건 실패
              {proposal.groundTruth.under > 0 &&
                `, 과소판정 ${proposal.groundTruth.under}건`}
              {proposal.groundTruth.couldNotRun && ", 평가를 하지 못했어요"}
            </p>
            <ul className="m-0 mt-1 grid list-none gap-1 p-0 text-xs/normal">
              {proposal.groundTruth.cases.map((item) => (
                <li key={item.id}>
                  <span aria-hidden="true">{item.ok ? "✓" : "✕"} </span>
                  {item.label}: 기대 {decisionLabel(item.expect)}, 결과{" "}
                  {decisionLabel(item.got)}
                  {item.under && " (과소판정)"}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* JSON 보고서가 있으면 같은 내용이 그 변경 목록과 '사람이 볼 것'에 있다 */}
      {!proposal.report && proposal.humanChecks.length > 0 && (
        <div>
          <h3 className={sectionHeading}>검토 필요 항목</h3>
          <ul
            className="m-0 grid list-none gap-1 p-0 text-sm/normal"
            aria-label={`${label} 검토 필요 항목`}
          >
            {proposal.humanChecks.map((check, index) => (
              <li key={index}>
                {check.changeId && <strong>{check.changeId}: </strong>}
                {check.text}
                {check.retryable && " (다시 실행하면 풀릴 수 있어요)"}
              </li>
            ))}
          </ul>
        </div>
      )}

      {proposal.report ? (
        <div role="group" aria-label={`${label} 변경 보고서`}>
          <h3 className={sectionHeading}>변경 보고서</h3>
          <RunReport
            report={proposal.report}
            shown={[
              ...shown,
              ...proposal.evidence.map((evidence) => evidence.excerpt),
            ]}
          />
        </div>
      ) : (
        <details>
          <summary className="cursor-pointer text-sm/normal font-bold">
            변경 보고서
          </summary>
          <pre className={`${box} mt-2`}>{proposal.reportText}</pre>
        </details>
      )}
    </section>
  );
}

export default RunProposal;
