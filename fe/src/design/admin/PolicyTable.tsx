import { panelClass } from "./adminStyles";
import { policyTone } from "./policyStatus";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useAdmin } from "./useAdmin";
import { policyLabels } from "./adminData";
import type { PolicyRecord, PolicyStatus } from "./adminData";
import { FilterPill, Pagination, StatusPill } from "./AdminPrimitives";
import AdminIcon from "./AdminIcon";

export default function PolicyTable({
  overview = false,
  extra = [],
}: {
  overview?: boolean;
  /** 예시 기록 앞에 붙일 실제 실행 기록 */
  extra?: PolicyRecord[];
}) {
  const { policies: demo } = useAdmin();
  const policies = useMemo(() => [...extra, ...demo], [extra, demo]);
  const [filter, setFilter] = useState<"all" | PolicyStatus>("all");
  const [page, setPage] = useState(1);
  const size = overview ? 3 : 5;
  const filtered = useMemo(
    () =>
      policies.filter((record) => filter === "all" || record.status === filter),
    [policies, filter]
  );
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const currentPage = Math.min(page, pages);
  const rows = filtered.slice((currentPage - 1) * size, currentPage * size);
  const filters: {
    key: "all" | PolicyStatus;
    label: string;
    tone: "gray" | "blue" | "coral";
  }[] = [
    { key: "all", label: "전체", tone: "gray" },
    { key: "review", label: "검토 필요", tone: "coral" },
    { key: "applied", label: "자동 반영", tone: "blue" },
    { key: "unchanged", label: "변경 없음", tone: "gray" },
    ...(policies.some((record) => record.status === "approved")
      ? [{ key: "approved", label: "승인 완료", tone: "blue" } as const]
      : []),
    ...(policies.some((record) => record.status === "rejected")
      ? [{ key: "rejected", label: "거절 완료", tone: "coral" } as const]
      : []),
  ];
  return (
    <section
      className={`${panelClass} flex ${overview ? "min-h-[318px]" : "min-h-[392px]"} flex-col`}
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="m-0 text-sm font-bold">
          {overview ? "최근 AI 정책 판단 로그" : "AI 정책 판단 상세 로그"}
        </h2>
        <div className="flex flex-wrap gap-1.5" aria-label="정책 로그 필터">
          {filters.map((item) => (
            <FilterPill
              key={item.key}
              active={filter === item.key}
              tone={item.tone}
              onClick={() => {
                setFilter(item.key);
                setPage(1);
              }}
            >
              {item.label}{" "}
              {item.key === "all"
                ? policies.length
                : policies.filter((record) => record.status === item.key)
                    .length}
            </FilterPill>
          ))}
        </div>
      </div>
      <div
        className="overflow-x-auto"
        tabIndex={0}
        aria-label="AI 정책 판단 로그 표"
      >
        <table className="w-full min-w-[750px] border-collapse text-left text-[11px]">
          <thead>
            <tr className="border-0 border-b border-solid border-pass-line text-pass-slate">
              {[
                "감지 시각",
                "출처 기관",
                "의약품명",
                "판단 변경 내용",
                "신뢰도",
                "상태",
                "관리",
              ].map((heading) => (
                <th
                  key={heading}
                  className="px-0 pb-3 font-medium last:text-right"
                >
                  {heading}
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
                <td className="w-[100px] py-3.5 text-pass-slate">
                  {record.timestamp}
                </td>
                <td className="w-[86px] font-bold">{record.source}</td>
                <td className="max-w-[175px] pr-3 font-bold">
                  {record.medication}
                </td>
                <td className="max-w-[240px] pr-3 text-pass-slate">
                  {record.change}
                </td>
                <td
                  className={`w-[55px] font-pass-label font-bold ${record.real ? "" : record.confidence < 80 ? "text-pass-coral" : record.confidence < 90 ? "text-[#2e5283]" : ""}`}
                >
                  {record.real ? "—" : `${record.confidence}%`}
                </td>
                <td className="w-[82px]">
                  <StatusPill tone={policyTone(record.status)}>
                    {policyLabels[record.status]}
                  </StatusPill>
                </td>
                <td className="w-6 text-right">
                  <Link
                    to={`/admin/policies/${record.id}`}
                    aria-label={`${record.medication} 정책 상세 보기`}
                    className={`inline-flex min-h-6 min-w-6 items-center justify-end ${record.status === "review" ? "text-pass-coral" : record.status === "applied" ? "text-pass-blue" : "text-pass-slate"}`}
                  >
                    <AdminIcon name="arrow" size={21} />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="py-8 text-center text-sm text-pass-slate">
            해당 상태의 기록이 없습니다.
          </p>
        )}
      </div>
      <Pagination page={currentPage} count={pages} onChange={setPage} />
    </section>
  );
}
