import { Navigate, Route, Routes, useLocation } from "react-router";
import PageNavigation from "./components/PageNavigation/PageNavigation";
import SiteHeader from "./components/SiteHeader/SiteHeader";
import AboutPage from "./pages/AboutPage";
import GuidePage from "./pages/GuidePage";
import HistoryPage from "./pages/HistoryPage";
import MainPage from "./pages/MainPage";
import MaintenanceRunPage from "./pages/MaintenanceRunPage";
import MaintenanceRunsPage from "./pages/MaintenanceRunsPage";

function App() {
  const { pathname } = useLocation();

  return (
    <div className="min-h-dvh">
      <a
        className="fixed -top-20 left-4 z-30 rounded-lg bg-teal px-4 py-3 text-white focus:top-4"
        href="#main-content"
      >
        본문으로 바로가기
      </a>
      <SiteHeader />
      <main
        id="main-content"
        className={`mx-auto mt-[60px] w-[calc(100%-3rem)] max-w-page mobile:mt-8 mobile:w-[calc(100%-2rem)] ${pathname === "/" ? "pb-40 mobile:pb-[140px]" : "mb-40 min-h-80 rounded-3xl border border-solid border-border bg-white p-8 mobile:p-6 [&_h1]:m-0 [&_h1]:mb-4 [&_h1]:text-[2rem] [&_p]:leading-[1.8] [&_p]:text-muted"}`}
      >
        <Routes>
          <Route path="/" element={<MainPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/maintenance" element={<MaintenanceRunsPage />} />
          <Route path="/maintenance/:runId" element={<MaintenanceRunPage />} />
          <Route path="/guide" element={<GuidePage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/info" element={<Navigate to="/guide" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <PageNavigation />
    </div>
  );
}

export default App;
