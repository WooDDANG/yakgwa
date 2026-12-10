import { Link } from "react-router";
import { apiUrl } from "../../api/client";
import PolicyDiff from "../PolicyDiff/PolicyDiff";
import RunReport from "../RunReport/RunReport";
import { isWebUrl } from "../../features/maintenance/format";
import type {
  ProposalEvidence,
  ProposalVersion,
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

/**
 * 수정안 버전 하나의 근거·정책 diff·변경 보고서.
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
