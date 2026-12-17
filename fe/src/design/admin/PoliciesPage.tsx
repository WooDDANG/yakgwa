import { PageTitle, Panel } from "./AdminPrimitives";
import { WeeklyPolicyChart, ChartLegend } from "./AdminCharts";
import { reviewReasons } from "./adminData";
import PolicyTable from "./PolicyTable";
import { useMemo } from "react";
import { useApiGet } from "../../api/useApiGet";
import { policyRecordOf } from "../../features/maintenance/adminPolicy";
import type { MaintenanceRunList } from "../../features/maintenance/types";

export default function PoliciesPage() {
  const runs = useApiGet<MaintenanceRunList>("/maintenance-runs");
  const extra = useMemo(
    () =>
      runs.status === "success"
        ? runs.data.runs.flatMap((run) => policyRecordOf(run) ?? [])
        : [],
    [runs]
  );
  return (
    <>
      <PageTitle
        extra={
          <div className="w-[310px] max-w-full pt-1">
            <div className="mb-2 flex items-center gap-3 text-[10px] font-bold">
              <span className="rounded-full bg-pass-light-sky px-2 text-white">
                현재 진행 중
              </span>
              일본 후생노동성 고시 동기화
            </div>
            <div className="flex items-center gap-1.5">
              <div className="h-1 flex-1 rounded-full bg-pass-navy">
                <div className="h-1 w-[78%] rounded-full bg-pass-blue" />
              </div>
              <span className="text-[11px] font-bold text-pass-blue">78%</span>
            </div>
          </div>
        }
      >
        AI 정책 유지보수 판단 기록
      </PageTitle>
      <div className="mb-5 grid grid-cols-[1.42fr_1fr] gap-5 max-[1100px]:grid-cols-1">
        <Panel
          title="주간 AI 판단 처리 추이"
          className="min-h-[270px]"
          extra={<ChartLegend />}
        >
          <WeeklyPolicyChart />
        </Panel>
        <Panel
          title="보류 · 검토 주요 사유"
          className="min-h-[270px]"
          extra={
            <span className="text-[10px] text-pass-slate">복수 사유 집계</span>
          }
        >
          <div className="flex flex-col gap-3">
            {reviewReasons.map((reason, index) => (
              <div key={reason.label}>
                <div className="mb-1 flex justify-between gap-2 text-[11px] font-bold">
                  <span>{reason.label}</span>
                  <span
                    className={
                      index === 0
                        ? "text-pass-coral"
                        : index === 1
                          ? "text-[#2e5283]"
                          : "text-pass-blue"
                    }
                  >
                    {reason.percent}%
                  </span>
                </div>
                <div className="h-2 rounded-full bg-pass-bg">
                  <div
                    style={{ width: `${reason.percent}%` }}
                    className={`h-2 rounded-full ${index === 0 ? "bg-pass-coral" : index === 1 ? "bg-pass-blue" : "bg-pass-light-sky"}`}
                  />
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>
      <PolicyTable extra={extra} />
      <p className="mt-5 mb-0 rounded-full bg-pass-bg px-4 py-3 text-[10px] text-pass-slate">
        신뢰도 80% 미만 판단은 자동 반영되지 않고 관리자 검토 큐로 이동합니다.
      </p>
    </>
  );
}
