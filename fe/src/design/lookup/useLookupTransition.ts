import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { RefObject } from "react";
import { useNavigate } from "react-router";
import { useDemo } from "../model/useDemo";
import { createLookupSceneMotion } from "./motion/lookupSceneMotion";
import type { LookupScenePhase } from "./motion/lookupSceneMotion";

export function useLookupTransition(rootRef: RefObject<HTMLElement | null>) {
  const { submitLookup } = useDemo();
  const navigate = useNavigate();
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [phase, setPhase] = useState<LookupScenePhase>("idle");
  const [progress, setProgress] = useState(0);
  const startedRef = useRef(false);
  const ticketTop = useRef<number | undefined>(undefined);
  // 판정 요청은 시작할 때 한 번만 보낸다. 효과가 StrictMode에서 다시 돌아도 이 요청을 이어 받는다.
  const assessmentRef = useRef<ReturnType<typeof submitLookup> | null>(null);
  const submitRef = useRef(submitLookup);

  useEffect(() => {
    submitRef.current = submitLookup;
  }, [submitLookup]);

  const start = useCallback(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    ticketTop.current = rootRef.current
      ?.querySelector(".pass-lookup-stage")
      ?.getBoundingClientRect().top;
    assessmentRef.current = submitRef.current();
    setPhase("collecting");
    setStartedAt(Date.now());
  }, [rootRef]);

  useLayoutEffect(() => {
    if (startedAt === null || !rootRef.current) return;
    let active = true;
    let finished = false;
    let sceneDone = false;
    let progressDone = false;
    let resultUrl: string | undefined;
    let timer: number | undefined;
    const scene = createLookupSceneMotion(rootRef.current, setPhase);

    function finish() {
      if (!active || finished || !sceneDone || !progressDone || !resultUrl)
        return;
      finished = true;
      navigate(resultUrl);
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

    // 판정 요청은 연출과 함께 보내고, 연출이 끝나도 응답이 없으면 기다린다.
    // 실패하면 연출을 되돌려 입력 화면에서 안내를 보여 준다.
    void assessmentRef.current?.then((path) => {
      if (!active) return;
      if (!path) {
        // 장면이 되돌리는 속성은 연출 시작 때 값이라, React가 숨김을 바꾸기 전에 먼저 취소한다.
        scene.cancel();
        startedRef.current = false;
        assessmentRef.current = null;
        setStartedAt(null);
        setPhase("idle");
        setProgress(0);
        return;
      }
      resultUrl = path;
      finish();
    });
    // 모션 감소 설정에서도 진행률은 1초마다 20%씩 증가해 5초에 완료한다.
    advance();
    void scene.start(ticketTop.current).then((completed) => {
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
