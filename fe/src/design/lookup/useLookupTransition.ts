import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { useNavigate } from "react-router";
import { useDemo } from "../model/useDemo";
import { createLookupSceneMotion } from "./motion/lookupSceneMotion";
import type { LookupScenePhase } from "./motion/lookupSceneMotion";

export function useLookupTransition(rootRef: RefObject<HTMLElement | null>) {
  const { completeLookup } = useDemo();
  const navigate = useNavigate();
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [phase, setPhase] = useState<LookupScenePhase>("idle");
  const [progress, setProgress] = useState(0);
  const startedRef = useRef(false);
  const completionRef = useRef(completeLookup);

  useEffect(() => {
    completionRef.current = completeLookup;
  }, [completeLookup]);

  const start = useCallback(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    setPhase("collecting");
    setStartedAt(Date.now());
  }, []);

  useEffect(() => {
    if (startedAt === null || !rootRef.current) return;
    let active = true;
    let finished = false;
    let sceneDone = false;
    let progressDone = false;
    let timer: number | undefined;
    const scene = createLookupSceneMotion(rootRef.current, setPhase);

    function finish() {
      if (!active || finished || !sceneDone || !progressDone) return;
      finished = true;
      completionRef.current();
      navigate("/results");
    }
    function advance() {
      window.clearTimeout(timer);
      if (!active || startedAt === null) return;
      const elapsed = Math.max(0, Date.now() - startedAt);
      const value = Math.min(100, Math.floor(elapsed / 1000) * 20);
      setProgress(value);
      progressDone = value === 100;
      if (progressDone) finish();
      else timer = window.setTimeout(advance, 1000 - (elapsed % 1000));
    }

    // 모션 감소 설정에서도 진행률은 1초마다 20%씩 증가해 5초에 완료한다.
    advance();
    void scene.start().then((completed) => {
      if (!active || !completed) return;
      sceneDone = true;
      finish();
    });
    document.addEventListener("visibilitychange", advance);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", advance);
      scene.cancel();
    };
  }, [startedAt, navigate, rootRef]);

  return { phase, progress, running: startedAt !== null, start };
}
