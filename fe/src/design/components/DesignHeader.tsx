import { useState } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { useDemo } from "../model/useDemo";
import LoginDialog from "../pages/LoginDialog";
import { textButtonClassName } from "./controlStyles";

const navigationItemClassName =
  "rounded-full px-4 py-1.5 text-xs font-semibold no-underline transition-colors mobile:px-3 compact:px-2.5";
const inactiveNavigationClassName = "text-pass-muted hover:bg-pass-bg";

export default function DesignHeader() {
  const { pathname, search, hash } = useLocation();
  const { session } = useDemo();
  const [showLogin, setShowLogin] = useState(false);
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
      <div className="ml-auto flex items-center gap-1">
        {!landing ? (
          <nav
            aria-label="페이지 이동"
            className="flex flex-wrap items-center gap-1 rounded-full border border-solid border-pass-line bg-white p-1.5 shadow-sm mobile:gap-0 mobile:p-1"
          >
            {links.map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  `${navigationItemClassName} ${isActive || (to === "/lookup" && pathname === "/results") ? "bg-pass-navy text-white" : inactiveNavigationClassName}`
                }
              >
                {label}
              </NavLink>
            ))}
            {session !== "member" && (
              <LoginButton onClick={() => setShowLogin(true)} />
            )}
          </nav>
        ) : null}
      </div>
      {showLogin && (
        <LoginDialog
          onClose={() => setShowLogin(false)}
          returnTo={landing ? "/lookup" : pathname + search + hash}
          preserveTrip={!landing}
        />
      )}
    </header>
  );
}

function LoginButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="로그인 창 열기"
      data-motion="none"
      onClick={onClick}
      className={`${textButtonClassName} ${navigationItemClassName} ${inactiveNavigationClassName} border-0 bg-transparent`}
    >
      로그인
    </button>
  );
}
