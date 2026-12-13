import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { emptyTrip, initialHistories } from "./fixtures";
import type { DemoPass, DemoSession, DemoTrip } from "./types";
import { DemoContext } from "./DemoContext";
import NotificationBar from "../components/NotificationBar";
export function DemoProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<DemoSession>(null);
  const [profileName, setProfileName] = useState("김여행");
  const [trip, setTrip] = useState<DemoTrip>(emptyTrip);
  const [result, setResult] = useState<DemoPass | null>(null);
  const [histories, setHistories] = useState<DemoPass[]>(initialHistories);
  const [caution, setCaution] = useState(true);
  const [notice, setNotice] = useState<{
    message: string;
    id: number;
    tone: "info" | "error";
  } | null>(null);
  const noticeId = useRef(0);
  const notify = useCallback(
    (message: string, tone: "info" | "error" = "info") => {
      noticeId.current += 1;
      setNotice({ message, tone, id: noticeId.current });
    },
    []
  );
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const completeLookup = useCallback(() => {
    const pass = {
      id: crypto.randomUUID(),
      trip: structuredClone(trip),
      createdAt: new Date().toISOString(),
    };
    setResult(pass);
    if (session === "member") setHistories((previous) => [pass, ...previous]);
  }, [session, trip]);

  function resetTrip() {
    setTrip(emptyTrip());
    setResult(null);
  }
  function logout() {
    setSession(null);
    resetTrip();
    notify("로그아웃했어요.");
  }

  return (
    <DemoContext.Provider
      value={{
        session,
        profileName,
        setProfileName,
        enterGuest: () => {
          setSession("guest");
          resetTrip();
        },
        login: (name) => {
          setSession("member");
          if (name?.trim()) setProfileName(name.trim());
        },
        logout,
        trip,
        setTrip,
        resetTrip,
        result,
        completeLookup,
        openPass: (pass) => {
          setResult(structuredClone(pass));
        },
        histories,
        removeHistory: (id) => {
          setHistories((previous) => previous.filter((pass) => pass.id !== id));
          notify("기록을 삭제했어요.");
        },
        clearHistory: () => {
          setHistories([]);
          notify("조회 기록을 모두 비웠어요.");
        },
        caution,
        setCaution,
        notify,
      }}
    >
      {children}
      {notice && (
        <NotificationBar
          key={notice.id}
          message={notice.message}
          tone={notice.tone}
        />
      )}
    </DemoContext.Provider>
  );
}
