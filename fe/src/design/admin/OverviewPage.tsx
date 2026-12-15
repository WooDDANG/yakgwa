import { useState } from "react";
import { PageTitle, Panel } from "./AdminPrimitives";
import { DailyViewsChart } from "./AdminCharts";
import SourceStatus from "./SourceStatus";
import PolicyTable from "./PolicyTable";
import { useAdmin } from "./useAdmin";
import { periodTotals, sources } from "./adminData";

export default function OverviewPage() {
  const { policies, retrying } = useAdmin();
  const [sourceFilter, setSourceFilter] = useState("all");
  const pending = policies.filter(
    (record) => record.status === "review"
  ).length;
  const cards = [
    {
      label: "일일 조회수",
      value: periodTotals.today.toLocaleString("ko-KR"),
      note: "전일 대비 +11.2%",
      color: "text-pass-blue",
      shape:
        "polygon(0 90%, 25% 60%, 50% 45%, 75% 35%, 100% 0%, 100% 100%, 0 100%)",
    },
    {
      label: "AI 판단 보류 비율",
      value: `${((pending / policies.length) * 100).toFixed(1)}%`,
      note: `${policies.length}건 중 ${pending}건 미검토`,
      color: "text-pass-coral",
      shape:
        "polygon(0 25%, 25% 45%, 50% 30%, 75% 65%, 100% 45%, 100% 100%, 0 100%)",
    },
    {
      label: "API 평균 응답",
      value: "182ms",
      note: "오류율 0.18%",
      color: "text-[#2e5283]",
      shape:
        "polygon(0 60%, 25% 50%, 50% 20%, 75% 40%, 100% 30%, 100% 100%, 0 100%)",
    },
    {
      label: "출처 수집 상태",
      value: retrying ? "2정상 · 2동기화" : "2정상 · 1동기화",
      note: retrying ? "호주 TGA 재시도 중" : "호주 TGA 1곳 응답 지연",
      color: "text-pass-coral",
      shape: "",
    },
  ];
  return (
    <>
      <PageTitle>운영 현황 대시보드</PageTitle>
      <div className="mb-6 grid grid-cols-4 gap-4 max-[1100px]:grid-cols-2 compact:grid-cols-1">
        {cards.map((card, index) => (
          <article
            key={card.label}
            className="relative min-h-[107px] min-w-0 overflow-hidden rounded-2xl border border-solid border-pass-line p-4"
          >
            <h2 className="m-0 text-xs font-normal text-pass-slate">
              {card.label}
            </h2>
            <p
              className={`relative z-1 mt-1 mb-1 font-pass-label font-extrabold ${index === 3 ? "text-base" : "text-2xl"} ${index === 1 ? "text-pass-coral" : ""}`}
            >
              {card.value}
            </p>
            <p
              className={`relative z-1 m-0 text-[10px] font-medium ${index === 1 ? "text-pass-slate" : card.color}`}
            >
              {card.note}
            </p>
            {card.shape ? (
              <img
                aria-hidden="true"
                alt=""
                src={`${import.meta.env.BASE_URL}images/design/admin/kpi-${["views", "review", "response"][index]}.svg`}
                className="absolute right-4 bottom-4 h-[30px] w-16"
              />
            ) : (
              <div
                aria-hidden="true"
                className="absolute right-4 bottom-5 flex items-end gap-1"
              >
                <span className="h-6 w-2 rounded-sm bg-pass-navy" />
                <span className="h-5 w-2 rounded-sm bg-pass-light-sky" />
                <span className="h-6 w-2 rounded-sm bg-pass-blue" />
                <span className="h-4 w-2 rounded-sm bg-pass-coral" />
              </div>
            )}
          </article>
        ))}
      </div>
      <div className="mb-6 grid grid-cols-[1.42fr_1fr] gap-5 max-[1100px]:grid-cols-1">
        <Panel
          title="일별 조회수"
          className="min-h-[282px]"
          extra={
            <span className="text-[10px] text-pass-slate">
              기간: 12월 3일 – 12월 14일
            </span>
          }
        >
          <DailyViewsChart />
        </Panel>
        <Panel
          title="규정 출처 동기화율"
          className="min-h-[282px]"
          extra={
            <select
              aria-label="규정 출처"
              value={sourceFilter}
              onChange={(event) => setSourceFilter(event.target.value)}
              className="min-h-7 w-20 rounded-full border border-solid border-pass-slate bg-white px-3 text-[11px] mobile:min-h-11"
            >
              <option value="all">전체</option>
              {sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.short}
                </option>
              ))}
            </select>
          }
        >
          <div className="pt-4">
            <SourceStatus filter={sourceFilter} />
          </div>
          <p className="mt-7 mb-0 text-right text-[11px] text-pass-slate">
            2026.12.14 10:47 기준
          </p>
        </Panel>
      </div>
      <PolicyTable overview />
    </>
  );
}
