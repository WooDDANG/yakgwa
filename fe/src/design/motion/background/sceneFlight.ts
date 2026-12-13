import type { SceneEffect, SceneSize } from "./sceneTypes";

type Point = { x: number; y: number };
const curves: Point[][] = [
  [
    { x: -170, y: 780 },
    { x: 230, y: 465 },
    { x: 640, y: 284 },
    { x: 1056, y: 364 },
  ],
  [
    { x: 1056, y: 364 },
    { x: 1260, y: 403 },
    { x: 1450, y: 490 },
    { x: 1610, y: 610 },
  ],
];
function curveAt(curve: Point[], t: number): Point {
  const inverse = 1 - t;
  return {
    x:
      inverse ** 3 * curve[0].x +
      3 * inverse ** 2 * t * curve[1].x +
      3 * inverse * t ** 2 * curve[2].x +
      t ** 3 * curve[3].x,
    y:
      inverse ** 3 * curve[0].y +
      3 * inverse ** 2 * t * curve[1].y +
      3 * inverse * t ** 2 * curve[2].y +
      t ** 3 * curve[3].y,
  };
}
// 호 길이 표를 한 번 만들어 곡선 구간 사이에서도 속도를 일정하게 유지한다.
const points = curves
  .flatMap((curve, index) =>
    Array.from({ length: 121 }, (_, step) => ({
      ...curveAt(curve, step / 120),
      skip: index > 0 && step === 0,
    }))
  )
  .filter((point) => !point.skip);
const distances = [0];
for (let index = 1; index < points.length; index += 1) {
  distances.push(
    distances[index - 1] +
      Math.hypot(
        points[index].x - points[index - 1].x,
        points[index].y - points[index - 1].y
      )
  );
}
const routeLength = distances[distances.length - 1];

function pointAt(time: number, size: SceneSize) {
  const cycle = Math.floor((time + 15) / 26);
  const distance = ((time + 15) / 26 - cycle) * routeLength;
  const index = Math.max(
    1,
    distances.findIndex((value) => value >= distance)
  );
  const fraction =
    (distance - distances[index - 1]) /
    (distances[index] - distances[index - 1]);
  const from = points[index - 1];
  const to = points[index];
  const x = ((from.x + (to.x - from.x) * fraction) * size.width) / 1440;
  const y = ((from.y + (to.y - from.y) * fraction) * size.height) / 1024;
  const angle = Math.atan2(
    ((to.y - from.y) * size.height) / 1024,
    ((to.x - from.x) * size.width) / 1440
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
      plane.style.transform = `translate(${point.x}px, ${point.y}px) translate(-50%, -50%) rotate(${point.angle}rad)`;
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
