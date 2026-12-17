import { Link, NavLink, useLocation } from "react-router";
import { useLandingTransition } from "../motion/LandingTransitionContext";
import ThemeToggle from "../theme/ThemeToggle";
import { useTheme } from "../theme/useTheme";
import { useDemo } from "../model/useDemo";

const navigationItemClassName =
  "rounded-full px-4 py-1.5 text-xs font-semibold no-underline transition-colors mobile:px-3 compact:px-2.5";
const inactiveNavigationClassName = "text-pass-muted hover:bg-pass-bg";

const links = [
  { to: "/lookup", label: "조회" },
  { to: "/history", label: "기록" },
  { to: "/profile", label: "내 정보" },
];

export default function DesignHeader() {
  const { pathname } = useLocation();
  const theme = useTheme(pathname);
  const { session } = useDemo();
  const transition = useLandingTransition();
  const isMember = session === "member";
  const landing = pathname === "/";
  const compactMenu = theme.enabled && !landing;
  const admin = /^\/admin(\/|$)/i.test(pathname);
  return (
    <header
      className={
        landing
          ? "absolute inset-x-0 top-0 z-20 mx-auto flex w-[calc(100%-2rem)] max-w-[1088px] flex-wrap items-center justify-between gap-3 pt-6 pb-5 mobile:gap-2 mobile:pt-4"
          : `sticky top-0 z-30 w-full ${admin ? "bg-pass-navy" : "bg-pass-bg"}`
      }
    >
      <div
        className={
          landing
            ? "contents"
            : "mx-auto flex w-[calc(100%-2rem)] max-w-[1088px] flex-wrap items-center justify-between gap-3 pt-6 pb-5 mobile:gap-2 mobile:pt-4"
        }
      >
        <Link
          data-compact-menu={compactMenu || undefined}
          to={isMember ? "/lookup" : "/"}
          onClick={(event) => {
            if (!isMember && !landing && transition) {
              event.preventDefault();
              transition.returnToLanding();
            }
          }}
          aria-label={isMember ? "약과 조회 페이지" : "약과 시작 화면"}
          className="inline-flex box-border h-[42px] shrink-0 items-center gap-3 rounded-full border border-solid border-pass-line bg-white px-4 text-pass-navy no-underline shadow-sm mobile:h-10 mobile:gap-2 mobile:px-3"
        >
          <img
            src="/images/design/yakgwa-logo.png"
            alt="YAKGWA"
            width={148}
            height={43}
            className="block h-auto w-[76px] mobile:w-[68px]"
          />
          <span className="border-0 border-l border-solid border-pass-line pl-2 text-[11px] font-bold">
            약과
          </span>
        </Link>
        <div className="ml-auto flex items-center gap-3.5 mobile:gap-2 compact:gap-1.5">
          {!landing && theme.enabled && (
            <ThemeToggle dark={theme.dark} onToggle={theme.toggle} />
          )}
          {!landing ? (
            <nav
              aria-label="페이지 이동"
              data-compact-menu={compactMenu || undefined}
              className="flex flex-wrap items-center gap-1 rounded-full border border-solid border-pass-line bg-pass-panel p-1.5 shadow-sm mobile:gap-0 mobile:p-1"
            >
              {links
                .filter(({ to }) => isMember || to !== "/history")
                .map(({ to, label }) => (
                  <NavLink
                    key={to}
                    to={to}
                    className={({ isActive }) =>
                      `${navigationItemClassName} ${isActive || (to === "/lookup" && (pathname === "/results" || pathname.startsWith("/results/"))) ? "bg-pass-selected text-pass-selected-ink" : inactiveNavigationClassName}`
                    }
                  >
                    {label}
                  </NavLink>
                ))}
            </nav>
          ) : null}
        </div>
      </div>
    </header>
  );
}
