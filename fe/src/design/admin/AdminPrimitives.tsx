import { panelClass, colors } from "./adminStyles";
import type { ReactNode } from "react";
import AdminIcon from "./AdminIcon";
import type { Period } from "./adminData";
export function Panel({
  title,
  extra,
  children,
  className = "",
}: {
  title: string;
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`${panelClass} ${className}`}>
      <div className="mb-5 flex min-h-6 items-center justify-between gap-3 mobile:flex-wrap">
        <h2 className="m-0 text-sm font-bold">{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}
export function PageTitle({
  children,
  extra,
}: {
  children: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <div className="mb-5 flex min-h-[49px] items-start justify-between gap-5 border-0 border-b border-solid border-pass-bg pb-4 mobile:flex-col">
      <h1 className="m-0 text-2xl font-bold mobile:text-xl">{children}</h1>
      {extra}
    </div>
  );
}
export function PeriodSelect({
  value,
  onChange,
  label = "조회 기간",
}: {
  value: Period;
  onChange: (value: Period) => void;
  label?: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value as Period)}
      className="min-h-7 w-20 rounded-full border border-solid border-pass-slate bg-white px-3 text-[11px] text-pass-navy mobile:min-h-11"
    >
      <option value="today">오늘</option>
      <option value="week">이번 주</option>
      <option value="month">이번 달</option>
    </select>
  );
}
export function StatusPill({
  children,
  tone,
}: {
  children: ReactNode;
  tone: "navy" | "blue" | "coral" | "gray";
}) {
  const backgrounds = {
    navy: "bg-pass-navy",
    blue: "bg-pass-blue",
    coral: "bg-pass-coral",
    gray: "bg-pass-slate",
  };
  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold text-white ${backgrounds[tone]}`}
    >
      {children}
    </span>
  );
}
export function Pagination({
  page,
  count,
  onChange,
}: {
  page: number;
  count: number;
  onChange: (page: number) => void;
}) {
  return (
    <nav
      aria-label="목록 페이지"
      className="mt-auto flex justify-center gap-3 pt-5 text-xs text-pass-slate"
    >
      <button
        aria-label="이전 페이지"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
        className="flex size-8 items-center justify-center rounded-full border-0 bg-transparent disabled:cursor-default disabled:opacity-30 mobile:size-11"
      >
        <AdminIcon name="chevron" size={13} className="rotate-90" />
      </button>
      <span
        aria-live="polite"
        className="flex min-w-12 items-center justify-center"
      >
        {page} / {Math.max(1, count)}
      </span>
      <button
        aria-label="다음 페이지"
        disabled={page >= count}
        onClick={() => onChange(page + 1)}
        className="flex size-8 items-center justify-center rounded-full border-0 bg-transparent disabled:cursor-default disabled:opacity-30 mobile:size-11"
      >
        <AdminIcon name="chevron" size={13} className="-rotate-90" />
      </button>
    </nav>
  );
}
export function FilterPill({
  active,
  children,
  onClick,
  tone = "gray",
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
  tone?: "blue" | "coral" | "gray";
}) {
  const text = {
    blue: "text-pass-blue",
    coral: "text-pass-coral",
    gray: "text-pass-slate",
  };
  return (
    <button
      aria-pressed={active}
      onClick={onClick}
      className={`min-h-6 rounded-full border border-solid px-3 py-1 text-[10px] mobile:min-h-11 ${active ? "border-pass-navy bg-pass-navy text-white" : `border-pass-slate bg-white ${text[tone]}`}`}
    >
      {children}
    </button>
  );
}
export function Ring({
  value,
  label,
  size = 112,
  tone = "navy",
  children,
}: {
  value: number;
  label: string;
  size?: number;
  tone?: keyof typeof colors;
  children?: ReactNode;
}) {
  return (
    <div
      role="img"
      aria-label={label}
      style={{
        width: size,
        height: size,
        background: `conic-gradient(${colors[tone]} ${value}%, #eef4fa 0)`,
      }}
      className="relative flex shrink-0 items-center justify-center rounded-full"
    >
      <div
        className={`absolute rounded-full bg-white ${size > 80 ? "inset-[14px]" : "inset-[5px]"}`}
      />
      <span className="relative text-center font-pass-label text-[10px] font-bold">
        {children ?? `${value}%`}
      </span>
    </div>
  );
}
