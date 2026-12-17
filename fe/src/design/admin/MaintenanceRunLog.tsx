import { Link } from "react-router";
import { useApiGet } from "../../api/useApiGet";
import { outcomeLabels, outcomeOf } from "../../features/maintenance/format";
import { policyStatusOf } from "../../features/maintenance/adminPolicy";
import type { MaintenanceRunList } from "../../features/maintenance/types";
import { policyLabels } from "./adminData";
import { StatusPill } from "./AdminPrimitives";
import { panelClass } from "./adminStyles";
import { policyTone } from "./policyStatus";

/** 실제 유지보수 실행 기록. 행을 누르면 관리자 정책 상세(`/admin/policies/:runId`)로 간다. */
export default function MaintenanceRunLog() {
  const runs = useApiGet<MaintenanceRunList>("/maintenance-runs");
  const rows =
    runs.status === "success"
      ? runs.data.runs.filter((run) => policyStatusOf(run) !== null)
      : [];
  return (
    <section className={`${panelClass} mb-5`}>
      <h2 className="m-0 mb-4 text-sm font-bold">실제 유지보수 실행 기록</h2>
      {runs.status === "loading" && (
        <p role="status" className="m-0 text-[11px] text-pass-slate">
          불러오는 중입니다.
        </p>
      )}
      {runs.status === "error" && (
        <p role="alert" className="m-0 text-[11px] text-pass-coral">
          유지보수 실행을 불러오지 못했습니다.
        </p>
      )}
      {runs.status === "success" && rows.length === 0 && (
        <p className="m-0 text-[11px] text-pass-slate">
          아직 완료된 실행이 없습니다.
        </p>
      )}
      {rows.length > 0 && (
        <table className="w-full border-collapse text-left text-[11px]">
          <thead>
            <tr className="border-0 border-b border-solid border-pass-line text-pass-slate">
              {["시작 시각", "제목", "결과", "상태", "관리"].map((heading) => (
                <th key={heading} className="pb-3 font-medium last:text-right">
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((run) => {
              const status = policyStatusOf(run)!;
              return (
                <tr
                  key={run.runId}
                  className="border-0 border-b border-solid border-pass-bg last:border-b-0"
                >
                  <td className="py-3 text-pass-slate">
                    {new Date(run.startedAt).toLocaleString("ko-KR")}
                  </td>
                  <td className="pr-3 font-bold">{run.title ?? run.runId}</td>
                  <td>{outcomeLabels[outcomeOf(run)]}</td>
                  <td>
                    <StatusPill tone={policyTone(status)}>
                      {policyLabels[status]}
                    </StatusPill>
                  </td>
                  <td className="text-right">
                    <Link
                      to={`/admin/policies/${encodeURIComponent(run.runId)}`}
                      aria-label={`실행 ${run.runId} 상세 보기`}
                      className="text-pass-blue"
                    >
                      상세
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
