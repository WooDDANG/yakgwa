import { Link, NavLink, useLocation } from "react-router";
import { useDemo } from "../model/useDemo";
import DemoIcon from "./DemoIcon";

export default function DesignHeader() {
  const { pathname } = useLocation();
  const { session } = useDemo();
  const landing = pathname === "/";
  const links = [
    { to: "/lookup", label: "조회" },
    ...(session === "member" ? [{ to: "/history", label: "기록" }] : []),
    { to: "/guide", label: "안내" },
    ...(session === "member" ? [{ to: "/profile", label: "내 정보" }] : []),
  ];
  return (
    <header
      className={`${landing ? "absolute inset-x-0 top-0 z-20" : "relative"} mx-auto flex w-[calc(100%-2rem)] ${pathname === "/lookup" ? "max-w-[976px]" : "max-w-[1088px]"} flex-wrap items-center justify-between gap-3 pt-6 pb-5 mobile:gap-2 mobile:pt-4`}
    >
      <Link
        to="/"
        aria-label="약과 시작 화면"
        className="inline-flex min-h-[38px] items-center gap-2 rounded-full border border-solid border-pass-line bg-white px-4 py-2 text-pass-navy no-underline shadow-sm mobile:px-3"
      >
        {landing || pathname === "/lookup" || pathname === "/results" ? (
          <span
            aria-hidden="true"
            className="size-[13px] shrink-0 bg-pass-coral [mask-image:url('/images/design/sky/airplane.svg')] [mask-size:contain] [mask-repeat:no-repeat] [mask-position:center]"
          />
        ) : (
          <DemoIcon name="plane" size={13} className="text-pass-coral" />
        )}
        <span className="font-pass-label text-[15px] font-bold tracking-[0.5px] mobile:text-[13px]">
          YAK<span className="text-pass-coral">G</span>WA
        </span>
        <span className="ml-1 border-0 border-l border-solid border-pass-line pl-2 text-[11px] font-semibold text-pass-muted mobile:hidden">
          약과
        </span>
      </Link>
      {!landing && (
        <nav
          aria-label="페이지 이동"
          className="flex flex-wrap items-center gap-1 rounded-full border border-solid border-pass-line bg-white p-1.5 shadow-sm mobile:gap-0 mobile:p-1"
        >
          {links.map(({ to, label }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `rounded-full px-4 py-2 text-xs font-semibold no-underline transition-colors mobile:px-3 compact:px-2.5 ${isActive || (to === "/lookup" && pathname === "/results") ? "bg-pass-navy text-white" : "text-pass-muted hover:bg-pass-bg"}`
              }
            >
              {label}
            </NavLink>
          ))}
        </nav>
      )}
    </header>
  );
}
