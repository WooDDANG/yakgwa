import { NavLink } from "react-router";
import Icon from "../Icon/Icon";

const navigationItems = [
  { to: "/", label: "조회", icon: "pill", size: 25 },
  { to: "/history", label: "기록", icon: "history", size: 23 },
  { to: "/guide", label: "안내", icon: "info", size: 23 },
  { to: "/maintenance", label: "점검", icon: "checklist", size: 23 },
] as const;

function PageNavigation() {
  return (
    <nav
      className="fixed bottom-0 left-1/2 z-10 grid w-[calc(100%-3rem)] max-w-page -translate-x-1/2 grid-cols-4 gap-2 rounded-t-3xl border border-b-0 border-solid border-border bg-white px-4 pt-[14px] pb-[max(24px,env(safe-area-inset-bottom))] shadow-navigation backdrop-blur-[12px] mobile:min-h-[86px] mobile:w-full mobile:gap-1 mobile:px-3 mobile:pt-2.5 mobile:pb-[max(16px,env(safe-area-inset-bottom))]"
      aria-label="페이지 이동"
    >
      {navigationItems.map(({ to, label, icon, size }) => (
        <NavLink
          key={to}
          to={to}
          end={to === "/"}
          className={({ isActive }) =>
            `flex min-h-[50px] items-center justify-center gap-3 self-start rounded-[17px] p-[0.7rem] text-base/normal font-semibold no-underline mobile:gap-2 mobile:text-sm/normal ${isActive ? "bg-mint text-teal" : "text-secondary hover:bg-surface"}`
          }
        >
          <Icon name={icon} size={size} />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

export default PageNavigation;
