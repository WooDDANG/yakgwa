import { useEffect } from "react";
import type { RefObject } from "react";
import { createStars } from "./sceneStars";
import { createMeteors } from "./sceneMeteors";
import { createMoonClouds, createLowerClouds } from "./sceneClouds";
import { createFlight } from "./sceneFlight";
import type { SceneEffect } from "./sceneTypes";

export function useNightMotion(
  ref: RefObject<HTMLDivElement | null>,
  enabled: boolean
) {
  useEffect(() => {
    const scene = ref.current;
    if (!enabled || !scene) return;
    const select = (selector: string) =>
      Array.from(scene.querySelectorAll<HTMLElement>(selector));
    const size = { width: scene.clientWidth, height: scene.clientHeight };
    const effects: SceneEffect[] = [
      createStars(select("[data-night-star]")),
      createMeteors(select("[data-night-meteor]"), size),
      createMoonClouds(select("[data-night-cloud]")),
      createLowerClouds(select("[data-night-lower-cloud]"), size),
      createFlight(
        scene.querySelector<HTMLElement>("[data-night-plane]")!,
        select("[data-flight-segment]"),
        size
      ),
    ];
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let frame: number | null = null;
    let previous: number | null = null;
    let elapsed = 0;
    function update() {
      effects.forEach((effect) => effect.update(elapsed));
    }
    function tick(timestamp: number) {
      if (previous !== null)
        elapsed += Math.min((timestamp - previous) / 1000, 0.1);
      previous = timestamp;
      update();
      frame = requestAnimationFrame(tick);
    }
    function synchronize() {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      previous = null;
      const running =
        Boolean(reduced) &&
        !document.hidden &&
        !reduced?.matches &&
        typeof requestAnimationFrame === "function";
      scene!.dataset.nightMotion = running ? "playing" : "paused";
      update();
      if (running) frame = requestAnimationFrame(tick);
    }
    function resize() {
      size.width = scene!.clientWidth;
      size.height = scene!.clientHeight;
      effects.forEach((effect) => effect.resize?.());
      update();
    }
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(scene);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", synchronize);
    reduced?.addEventListener("change", synchronize);
    synchronize();
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", synchronize);
      reduced?.removeEventListener("change", synchronize);
    };
  }, [enabled, ref]);
}
