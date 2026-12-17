import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router";
import { DemoProvider } from "./model/DemoProvider";
import DesignHeader from "./components/DesignHeader";
import FloatingYakgwaNotice from "./components/FloatingYakgwaNotice";
import LandingPage from "./pages/LandingPage";
import LoginDialog from "./pages/LoginDialog";
import ProfilePage from "./pages/ProfilePage";
import GuidePage from "./pages/GuidePage";
import LookupPage from "./lookup/LookupPage";
import SavedResultRoute from "./results/SavedResultRoute";
import ResultsPage from "./results/ResultsPage";
import HistoryPage from "./history/HistoryPage";
import MaintenanceRunsPage from "../pages/MaintenanceRunsPage";
import MaintenanceRunPage from "../pages/MaintenanceRunPage";
import AdminLayout from "./admin/AdminLayout";
import OverviewPage from "./admin/OverviewPage";
import UsagePage from "./admin/UsagePage";
import PoliciesPage from "./admin/PoliciesPage";
import PolicyDetailPage from "./admin/PolicyDetailPage";
import MetricsPage from "./admin/MetricsPage";

import "./fonts.css";
import "./motion/controls.css";
import { useControlMotion } from "./motion/useControlMotion";
import LandingTransitionCurtain from "./motion/LandingTransitionCurtain";
import { LandingTransitionContext } from "./motion/LandingTransitionContext";
import { preloadProfileMascots } from "./profile/profileMascot";

function ExistingPage({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto mt-8 w-[calc(100%-2rem)] max-w-[1088px] rounded-3xl bg-white p-8 mobile:p-5">
      {children}
    </div>
  );
}
const RETURN_NAVIGATE_DELAY_MS = 960;

type ActiveCurtain = {
  id: number;
  direction: "down" | "up";
};

function canRunLandingTransition() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function DesignRoutes() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const motionRoot = useRef<HTMLDivElement>(null);
  const returnTimerRef = useRef<number | null>(null);
  const curtainSeqRef = useRef(0);
  const [activeCurtain, setActiveCurtain] = useState<ActiveCurtain | null>(
    null
  );
  const [landingLoginOpen, setLandingLoginOpen] = useState(false);
  const [landingLoginExiting, setLandingLoginExiting] = useState(false);

  useEffect(() => {
    return () => {
      if (returnTimerRef.current !== null) {
        window.clearTimeout(returnTimerRef.current);
      }
    };
  }, []);

  const clearReturnTimer = useCallback(() => {
    if (returnTimerRef.current !== null) {
      window.clearTimeout(returnTimerRef.current);
      returnTimerRef.current = null;
    }
  }, []);

  const finishCurtain = useCallback((id: number) => {
    setActiveCurtain((current) => {
      if (current?.id !== id) return current;
      if (current.direction === "down") {
        setLandingLoginOpen(false);
        setLandingLoginExiting(false);
      }
      return null;
    });
  }, []);

  const enterLookup = useCallback(() => {
    clearReturnTimer();
    if (!canRunLandingTransition()) {
      setActiveCurtain(null);
      navigate("/lookup");
      return;
    }
    const id = ++curtainSeqRef.current;
    setActiveCurtain({ id, direction: "down" });
    navigate("/lookup");
  }, [clearReturnTimer, navigate]);

  const openLandingLogin = useCallback(() => {
    setActiveCurtain((current) =>
      current?.direction === "up" ? null : current
    );
    setLandingLoginExiting(false);
    setLandingLoginOpen(true);
  }, []);

  const returnToLanding = useCallback(() => {
    if (activeCurtain?.direction === "up") return;
    clearReturnTimer();
    setLandingLoginOpen(false);
    setLandingLoginExiting(false);
    if (!canRunLandingTransition()) {
      setActiveCurtain(null);
      navigate("/");
      return;
    }
    const id = ++curtainSeqRef.current;
    setActiveCurtain({ id, direction: "up" });
    returnTimerRef.current = window.setTimeout(() => {
      returnTimerRef.current = null;
      navigate("/");
    }, RETURN_NAVIGATE_DELAY_MS);
  }, [activeCurtain?.direction, clearReturnTimer, navigate]);

  const handleLandingLoginAuthenticated = useCallback(() => {
    clearReturnTimer();
    if (!canRunLandingTransition()) {
      setLandingLoginOpen(false);
      setLandingLoginExiting(false);
      setActiveCurtain(null);
      navigate("/lookup");
      return true;
    }
    const id = ++curtainSeqRef.current;
    setLandingLoginExiting(true);
    setActiveCurtain({ id, direction: "down" });
    navigate("/lookup");
    return true;
  }, [clearReturnTimer, navigate]);

  const transitionContext = useMemo(
    () => ({ enterLookup, openLandingLogin, returnToLanding }),
    [enterLookup, openLandingLogin, returnToLanding]
  );

  useControlMotion(motionRoot, pathname);
  useEffect(() => {
    preloadProfileMascots();
  }, []);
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
    console.log("[약과 UI]", {
      action,
      screen: pathname.startsWith("/results/") ? "/results/:id" : pathname,
    });
  }
  return (
    <LandingTransitionContext.Provider value={transitionContext}>
      <div
        ref={motionRoot}
        data-design-motion
        data-landing={pathname === "/" || undefined}
        data-landing-transition={activeCurtain ? "true" : undefined}
        data-entering-from-landing={
          activeCurtain?.direction === "down" ? "true" : undefined
        }
        onClickCapture={logClick}
        className={`min-h-dvh font-body text-pass-ink selection:bg-pass-blue/25 ${pathname === "/admin" || pathname.startsWith("/admin/") ? "bg-pass-navy" : "bg-pass-bg"}`}
      >
        {activeCurtain && (
          <LandingTransitionCurtain
            key={activeCurtain.id}
            direction={activeCurtain.direction}
            onDone={() => finishCurtain(activeCurtain.id)}
          />
        )}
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
            <Route path="/results" element={<ResultsPage />} />
            <Route path="/results/:id" element={<SavedResultRoute />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<OverviewPage />} />
              <Route path="usage" element={<UsagePage />} />
              <Route path="policies" element={<PoliciesPage />} />
              <Route path="policies/:id" element={<PolicyDetailPage />} />
              <Route path="metrics" element={<MetricsPage />} />
            </Route>

            <Route path="/guide" element={<GuidePage />} />
            <Route path="/info" element={<Navigate to="/guide" replace />} />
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
        <FloatingYakgwaNotice
          hidden={
            pathname === "/" ||
            pathname === "/admin" ||
            pathname.startsWith("/admin/")
          }
          isLanding={pathname === "/"}
        />
        {landingLoginOpen && (
          <LoginDialog
            exiting={landingLoginExiting}
            onAuthenticated={handleLandingLoginAuthenticated}
            onClose={() => {
              if (!landingLoginExiting) setLandingLoginOpen(false);
            }}
          />
        )}
      </div>
    </LandingTransitionContext.Provider>
  );
}
export default function DesignApp() {
  return (
    <DemoProvider>
      <DesignRoutes />
    </DemoProvider>
  );
}
