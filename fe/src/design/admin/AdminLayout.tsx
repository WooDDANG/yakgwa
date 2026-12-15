import { useState } from "react";
import { NavLink, Outlet } from "react-router";
import { AdminProvider } from "./AdminState";
import { useAdmin } from "./useAdmin";
import { systemMetrics, periodTotals } from "./adminData";
import AdminIcon from "./AdminIcon";
const links = [
  { to: "/admin", label: "운영 현황 종합", end: true },
  { to: "/admin/usage", label: "사이트 사용 내역", end: false },
  { to: "/admin/policies", label: "AI 정책 판단 기록", end: false },
  { to: "/admin/metrics", label: "시스템 운영 척도", end: false },
];
function AdminShell() {
  const [expanded, setExpanded] = useState(false);
  const { policies, retrying } = useAdmin();
  const pending = policies.filter(
    (record) => record.status === "review"
  ).length;
  const metrics = [
    ["검토 대기", `${pending}건`],
    ["오늘 조회수", periodTotals.today.toLocaleString("ko-KR")],
    ["판단 보류율", `${((pending / policies.length) * 100).toFixed(1)}%`],
    ["API 응답 · 오류", `182ms / ${systemMetrics.errorRate}%`],
    ["출처 수집", retrying ? "2정상 · 2동기화" : "2정상 · 1동기화 · 1지연"],
  ];
  return (
    <div className="mx-auto grid w-[calc(100%-2rem)] max-w-[1088px] grid-cols-[150px_minmax(0,1fr)] items-start gap-6 pt-1 tablet:grid-cols-1 tablet:gap-4">
      <aside className="flex min-h-[884px] flex-col text-white tablet:min-h-0">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls="admin-menu"
          onClick={() => setExpanded(!expanded)}
          className="hidden min-h-11 items-center justify-between rounded-full border-0 bg-white px-5 text-sm font-bold text-pass-navy tablet:flex"
        >
          관리자 메뉴{" "}
          <AdminIcon
            name="chevron"
            size={14}
            className={expanded ? "rotate-180" : ""}
          />
        </button>
        <div
          id="admin-menu"
          className={`flex flex-1 flex-col ${expanded ? "" : "tablet:hidden"}`}
        >
          <nav
            aria-label="관리자 메뉴"
            className="flex flex-col gap-1.5 pt-5 tablet:pt-3"
          >
            {links.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                end={link.end}
                onClick={() => setExpanded(false)}
                className={({ isActive }) =>
                  `flex min-h-10 items-center gap-3 rounded-full px-4 text-[11px] font-bold no-underline ${isActive ? "bg-white text-pass-navy" : "text-white hover:bg-white/10"}`
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      aria-hidden="true"
                      className={`size-2 shrink-0 rounded-full ${isActive ? "bg-pass-coral" : "bg-pass-light-sky"}`}
                    />
                    {link.label}
                  </>
                )}
              </NavLink>
            ))}
          </nav>
          <dl className="mt-[66px] mb-0 flex flex-col gap-6 border-0 border-y border-solid border-white/45 px-4 py-12 text-[11px] tablet:mt-4 tablet:grid tablet:grid-cols-2 tablet:gap-5 tablet:py-5">
            {metrics.map(([label, value]) => (
              <div key={label}>
                <dt className="mb-1.5 text-white/70">{label}</dt>
                <dd className="m-0 font-bold">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="mx-3 mt-auto rounded-[18px] bg-[#2e5283] p-4 tablet:mt-4">
            <p className="mt-0 mb-2 font-pass-label text-[10px] font-bold text-pass-light-sky">
              2026.12.14
            </p>
            <p className="mt-0 mb-3 text-xs/[1.7] font-bold">
              신규 규정 변경
              <br />
              3건 감지
            </p>
            <NavLink
              to="/admin/policies"
              onClick={() => setExpanded(false)}
              className="block rounded-xl bg-pass-coral px-2 py-2 text-center text-[11px] font-bold text-white no-underline"
            >
              규정 변경 확인
            </NavLink>
          </div>
          <p className="mb-0 mt-3 text-center text-[10px] text-white/50">
            디자인 미리보기 · 예시 데이터
          </p>
        </div>
      </aside>
      <div className="min-h-[884px] min-w-0 rounded-2xl bg-white p-7 text-pass-navy tablet:min-h-0 mobile:p-4">
        <Outlet />
      </div>
    </div>
  );
}
export default function AdminLayout() {
  return (
    <AdminProvider>
      <AdminShell />
    </AdminProvider>
  );
}
