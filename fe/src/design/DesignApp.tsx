import { useEffect, useRef } from "react";
import type { MouseEvent, ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { DemoProvider } from "./model/DemoProvider";
import { useDemo } from "./model/useDemo";
import DesignHeader from "./components/DesignHeader";
import LandingPage from "./pages/LandingPage";
import ProfilePage from "./pages/ProfilePage";
import GuidePage from "./pages/GuidePage";
import LookupPage from "./lookup/LookupPage";
import LoadingPage from "./lookup/LoadingPage";
import ResultsPage from "./results/ResultsPage";
import HistoryPage from "./history/HistoryPage";
import MaintenanceRunsPage from "../pages/MaintenanceRunsPage";
import MaintenanceRunPage from "../pages/MaintenanceRunPage";
import AboutPage from "../pages/AboutPage";
import "./fonts.css";
import "./motion/controls.css";
import { useControlMotion } from "./motion/useControlMotion";

function MemberOnly({ children }: { children: ReactNode }) {
  const { session } = useDemo();
  return session === "member" ? children : <Navigate to="/" replace />;
}
function ExistingPage({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto mt-8 w-[calc(100%-2rem)] max-w-[1088px] rounded-3xl bg-white p-8 mobile:p-5">
      {children}
    </div>
  );
}
function DesignRoutes() {
  const { pathname } = useLocation();
  const motionRoot = useRef<HTMLDivElement>(null);
  useControlMotion(motionRoot, pathname);
  useEffect(() => {
    window.scrollTo?.({ top: 0, behavior: "instant" });
  }, [pathname]);
  function logClick(event: MouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element)) return;
    const control = event.target.closest(
      "button, a, summary, select, input[type=checkbox], input[type=radio]"
    );
    if (!control) return;
    const action =
      control.getAttribute("data-action") ??
      control.getAttribute("aria-label") ??
      control.textContent?.trim().replace(/\s+/g, " ").slice(0, 90) ??
      control.tagName;
    console.log("[약과 UI]", { action, screen: pathname });
  }
  return (
    <div
      ref={motionRoot}
      data-design-motion
      onClickCapture={logClick}
      className="min-h-dvh bg-pass-bg font-body text-pass-navy selection:bg-pass-blue/25"
    >
      <a
        href="#design-content"
        className="fixed -top-20 left-4 z-50 rounded-xl bg-pass-navy px-4 py-3 text-white focus-visible:top-4"
      >
        본문으로 바로가기
      </a>
      <DesignHeader />
      <main id="design-content" className={pathname === "/" ? "" : "pb-16"}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/lookup" element={<LookupPage />} />
          <Route path="/loading" element={<LoadingPage />} />
          <Route path="/results" element={<ResultsPage />} />
          <Route
            path="/history"
            element={
              <MemberOnly>
                <HistoryPage />
              </MemberOnly>
            }
          />
          <Route
            path="/profile"
            element={
              <MemberOnly>
                <ProfilePage />
              </MemberOnly>
            }
          />
          <Route path="/guide" element={<GuidePage />} />
          <Route path="/info" element={<Navigate to="/guide" replace />} />
          <Route
            path="/about"
            element={
              <ExistingPage>
                <AboutPage />
              </ExistingPage>
            }
          />
          <Route
            path="/maintenance"
            element={
              <ExistingPage>
                <MaintenanceRunsPage />
              </ExistingPage>
            }
          />
          <Route
            path="/maintenance/:runId"
            element={
              <ExistingPage>
                <MaintenanceRunPage />
              </ExistingPage>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}
export default function DesignApp() {
  return (
    <DemoProvider>
      <DesignRoutes />
    </DemoProvider>
  );
}
