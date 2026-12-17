import type { SceneEffect, SceneSize } from "./sceneTypes";

type Point = { x: number; y: number };
// 왼쪽 아래에서 오른쪽 위로 아주 완만한 호를 그리며 비행한다.
const startPoint: Point = { x: -160, y: 770 };
const controlPoint: Point = { x: 720, y: 455 };
const endPoint: Point = { x: 1600, y: 340 };
const PLANE_ANGLE_OFFSET = (10 * Math.PI) / 180;
const INITIAL_TIME_OFFSET = 2.2;

function pointAt(time: number, size: SceneSize) {
  const shiftedTime = time + INITIAL_TIME_OFFSET;
  const cycle = Math.floor(shiftedTime / 26);
  const t = shiftedTime / 26 - cycle;
  const inv = 1 - t;
  const rawX =
    inv * inv * startPoint.x +
    2 * inv * t * controlPoint.x +
    t * t * endPoint.x;
  const rawY =
    inv * inv * startPoint.y +
    2 * inv * t * controlPoint.y +
    t * t * endPoint.y;
  const rawDx =
    2 * inv * (controlPoint.x - startPoint.x) +
    2 * t * (endPoint.x - controlPoint.x);
  const rawDy =
    2 * inv * (controlPoint.y - startPoint.y) +
    2 * t * (endPoint.y - controlPoint.y);
  const x = (rawX * size.width) / 1440;
  const y = (rawY * size.height) / 1024;
  const angle = Math.atan2(
    (rawDy * size.height) / 1024,
    (rawDx * size.width) / 1440
  );
  return { x, y, angle, cycle };
}

export function createFlight(
  plane: HTMLElement,
  trail: HTMLElement[],
  size: SceneSize
): SceneEffect {
  function tailAt(time: number) {
    const point = pointAt(time, size);
    const tail = Math.max(8, plane.offsetWidth * 0.4);
    return {
      ...point,
      x: point.x - Math.cos(point.angle) * tail,
      y: point.y - Math.sin(point.angle) * tail,
    };
  }
  return {
    update(time) {
      const point = pointAt(time, size);
      plane.style.transform = `translate(${point.x}px, ${point.y}px) translate(-50%, -50%) rotate(${point.angle + PLANE_ANGLE_OFFSET}rad)`;
      plane.dataset.flightCycle = String(point.cycle);
      const currentSample = Math.floor(time / 0.2) * 0.2;
      trail.forEach((segment, index) => {
        const toTime = currentSample - index * 0.2;
        const fromTime = toTime - 0.1;
        const age = time - toTime;
        if (fromTime < 0 || age > 4) {
          segment.style.opacity = "0";
          return;
        }
        const from = tailAt(fromTime);
        const to = tailAt(toTime);
        if (from.cycle !== to.cycle) {
          segment.style.opacity = "0";
          return;
        }
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        segment.style.width = Math.hypot(dx, dy) + "px";
        segment.style.transform = `translate(${from.x}px, ${from.y}px) rotate(${Math.atan2(dy, dx)}rad)`;
        segment.style.opacity = String(0.62 * Math.max(0, 1 - age / 4) ** 1.7);
      });
    },
  };
}
