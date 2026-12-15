import { panelClass } from "./adminStyles";
import { useState } from "react";
import { DailyViewsChart, DecisionDonut } from "./AdminCharts";
import {
  PageTitle,
  Panel,
  PeriodSelect,
  FilterPill,
  Pagination,
  StatusPill,
} from "./AdminPrimitives";
import { queryLabels, queryRecords } from "./adminData";
import type { Period, QueryRecord, QueryStatus } from "./adminData";
import AdminIcon from "./AdminIcon";
import DesignModal from "../components/DesignModal";

const queryTone = (status: QueryStatus) =>
  status === "allowed" ? "navy" : status === "caution" ? "blue" : "coral";
function QueryDetails({
  record,
  close,
}: {
  record: QueryRecord;
  close: () => void;
}) {
  return (
    <DesignModal
      title="검색 기록 상세"
      onClose={close}
      description="시안 확인을 위한 예시 조회 기록입니다."
    >
      <dl className="my-5 divide-y divide-pass-line rounded-2xl border border-solid border-pass-line px-5">
        {[
          ["검색 일시", record.timestamp],
          ["성분명 / 품목", record.medication],
          ["노선", record.route],
          ["신뢰도", `${record.confidence}%`],
          ["판정 결과", queryLabels[record.status]],
        ].map(([label, value]) => (
          <div
            key={label}
            className="grid grid-cols-[100px_1fr] gap-3 py-3 text-sm mobile:grid-cols-1 mobile:gap-1"
          >
            <dt className="font-bold text-pass-muted">{label}</dt>
            <dd className="m-0">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mb-1 text-xs/[1.7] text-pass-slate">
        실제 의약품 반입 판단에 사용할 수 없는 디자인 예시입니다.
      </p>
    </DesignModal>
  );
}
export default function UsagePage() {
  const [period, setPeriod] = useState<Period>("today");
  const [filter, setFilter] = useState<"all" | QueryStatus>("all");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<QueryRecord | null>(null);
  const filtered = queryRecords.filter(
    (record) => filter === "all" || record.status === filter
  );
  const pages = Math.max(1, Math.ceil(filtered.length / 5));
  const rows = filtered.slice((page - 1) * 5, page * 5);
  return (
    <>
      <PageTitle>사이트 사용 내역</PageTitle>
      <div className="mb-5 grid grid-cols-[1.7fr_1fr] gap-6 max-[1100px]:grid-cols-1">
        <Panel
          title="일별 조회수"
          className="min-h-[270px]"
          extra={
            <span className="text-[10px] text-pass-slate">
              기간: 12월 3일 – 12월 14일
            </span>
          }
        >
          <DailyViewsChart />
        </Panel>
        <Panel
          title="조회 결과 판정 비율"
          className="min-h-[270px]"
          extra={
            <PeriodSelect
              value={period}
              onChange={setPeriod}
              label="조회 결과 판정 비율 기간"
            />
          }
        >
          <DecisionDonut period={period} />
        </Panel>
      </div>
      <section className={`${panelClass} flex min-h-[470px] flex-col`}>
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <h2 className="m-0 text-sm font-bold">검색 기록 로그</h2>
          <div className="flex flex-wrap gap-1.5" aria-label="검색 로그 필터">
            <FilterPill
              active={filter === "all"}
              onClick={() => {
                setFilter("all");
                setPage(1);
              }}
            >
              전체 {queryRecords.length}
            </FilterPill>
            {(["prohibited", "caution", "allowed"] as const).map((status) => (
              <FilterPill
                key={status}
                active={filter === status}
                tone={
                  status === "prohibited"
                    ? "coral"
                    : status === "caution"
                      ? "blue"
                      : "gray"
                }
                onClick={() => {
                  setFilter(status);
                  setPage(1);
                }}
              >
                {queryLabels[status]}{" "}
                {
                  queryRecords.filter((record) => record.status === status)
                    .length
                }
              </FilterPill>
            ))}
          </div>
        </div>
        <div
          className="overflow-x-auto"
          tabIndex={0}
          aria-label="검색 기록 로그 표"
        >
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-0 border-b border-solid border-pass-line text-pass-slate">
                {[
                  "검색 일시",
                  "성분명 / 품목",
                  "노선",
                  "신뢰도",
                  "판정 결과",
                  "상세 결과",
                ].map((label) => (
                  <th key={label} className="pb-3 font-medium last:text-right">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((record) => (
                <tr
                  key={record.id}
                  className="border-0 border-b border-solid border-pass-bg last:border-b-0"
                >
                  <td className="w-[130px] py-3.5 text-pass-slate">
                    {record.timestamp}
                  </td>
                  <td className="pr-3 font-bold">{record.medication}</td>
                  <td className="text-pass-slate">{record.route}</td>
                  <td
                    className={`font-pass-label font-bold ${record.confidence < 80 ? "text-pass-coral" : record.confidence < 90 ? "text-[#2e5283]" : ""}`}
                  >
                    {record.confidence}%
                  </td>
                  <td>
                    <StatusPill tone={queryTone(record.status)}>
                      {queryLabels[record.status]}
                    </StatusPill>
                  </td>
                  <td className="text-right">
                    <button
                      onClick={() => setSelected(record)}
                      aria-label={`${record.medication} 검색 상세 보기`}
                      className={`inline-flex size-7 items-center justify-end border-0 bg-transparent p-0 ${record.status === "prohibited" ? "text-pass-coral" : record.status === "caution" ? "text-pass-blue" : "text-pass-slate"}`}
                    >
                      <AdminIcon name="arrow" size={21} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination page={page} count={pages} onChange={setPage} />
      </section>
      {selected && (
        <QueryDetails record={selected} close={() => setSelected(null)} />
      )}
    </>
  );
}
