import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useDemo } from "../model/useDemo";

export type LookupTransitionPhase = "idle" | "ticket" | "fade" | "pouch";

type LookupRun = {
  started: number;
  duration: number;
  reducedMotion: boolean;
};

export function useLookupTransition() {
  const { completeLookup } = useDemo();
  const navigate = useNavigate();
  const [phase, setPhase] = useState<LookupTransitionPhase>("idle");
  const [progress, setProgress] = useState(0);
  const [run, setRun] = useState<LookupRun | null>(null);
  const runRef = useRef<LookupRun | null>(null);
  const completionRef = useRef(completeLookup);
  const finishedRef = useRef(false);

  useEffect(() => {
    completionRef.current = completeLookup;
  }, [completeLookup]);

  const start = useCallback(() => {
    // 같은 렌더 사이에 들어오는 중복 클릭도 새 조회를 만들지 않는다.
    if (runRef.current) return;
    const reducedMotion = Boolean(
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    );
    const nextRun = {
      started: Date.now(),
      duration: reducedMotion ? 1000 : 4400,
      reducedMotion,
    };
    runRef.current = nextRun;
    setRun(nextRun);
    setPhase(reducedMotion ? "pouch" : "ticket");
    setProgress(0);
  }, []);

  useEffect(() => {
    if (!run) return;

    function finish() {
      if (finishedRef.current) return;
      finishedRef.current = true;
      setPhase("pouch");
      setProgress(100);
      completionRef.current();
      navigate("/results");
    }

    function tick() {
      if (!run || finishedRef.current) return;
      const elapsed = Date.now() - run.started;
      // 디자인용 진행률이다. 마지막 200ms에는 100% 상태를 보여 준다.
      setProgress(
        Math.min(100, Math.round((elapsed / (run.duration - 200)) * 100))
      );
      setPhase(
        run.reducedMotion || elapsed >= 2200
          ? "pouch"
          : elapsed >= 1500
            ? "fade"
            : "ticket"
      );
      if (elapsed >= run.duration) finish();
    }

    tick();
    if (finishedRef.current) return;
    const timer = window.setInterval(tick, 80);
    const completed = window.setTimeout(
      finish,
      Math.max(0, run.duration - (Date.now() - run.started))
    );
    // 백그라운드 탭에서 돌아와도 실제 경과 시간에 맞는 장면을 보여 준다.
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(completed);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [run, navigate]);

  return { phase, progress, running: run !== null, start };
}
