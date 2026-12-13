import { Component, lazy, Suspense, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

const ShaderCanvas = lazy(() => import("./ShaderCanvas"));

class GradientBoundary extends Component<
  { children: ReactNode; onFailure: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFailure();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export default function LandingGradient() {
  const rootRef = useRef<HTMLDivElement>(null);
  // WebGL이 없는 환경에서는 무거운 렌더러도 불러오지 않는다.
  const [supported, setSupported] = useState(
    () =>
      typeof window !== "undefined" &&
      typeof window.WebGL2RenderingContext !== "undefined"
  );
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const synchronize = () =>
      setPlaying(!preference?.matches && !document.hidden);
    synchronize();
    preference?.addEventListener("change", synchronize);
    document.addEventListener("visibilitychange", synchronize);
    const root = rootRef.current;
    const stop = () => setSupported(false);
    root?.addEventListener("webglcontextlost", stop, true);

    return () => {
      preference?.removeEventListener("change", synchronize);
      document.removeEventListener("visibilitychange", synchronize);
      root?.removeEventListener("webglcontextlost", stop, true);
    };
  }, []);

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      data-shader-state={
        supported ? (playing ? "playing" : "paused") : "fallback"
      }
      className="pointer-events-none absolute inset-0 -z-20 overflow-hidden bg-[radial-gradient(ellipse_at_75%_75%,var(--color-pass-blue)_0%,var(--color-pass-midnight)_45%,var(--color-pass-navy)_100%)]"
    >
      {supported && (
        <GradientBoundary onFailure={() => setSupported(false)}>
          <Suspense fallback={null}>
            <ShaderCanvas
              playing={playing}
              onFailure={() => setSupported(false)}
            />
          </Suspense>
        </GradientBoundary>
      )}
    </div>
  );
}
