import { clamp, randomBetween, smoothstep } from "./sceneTypes";
import type { SceneEffect, SceneSize } from "./sceneTypes";

type Meteor = {
  node: HTMLElement;
  head: HTMLElement;
  segments: HTMLElement[];
  x: number;
  y: number;
  dx: number;
  dy: number;
  start: number;
  fall: number;
  rest: number;
};

// 지나온 궤적을 그 자리에 남겼다가 흐리게 하며, 두 유성은 서로 다른 영역을 쓴다.
export function createMeteors(
  nodes: HTMLElement[],
  size: SceneSize
): SceneEffect {
  const meteors: Meteor[] = nodes.map((node, index) => ({
    node,
    head: node.querySelector<HTMLElement>("[data-meteor-head]")!,
    segments: Array.from(
      node.querySelectorAll<HTMLElement>("[data-meteor-segment]")
    ),
    x: 0,
    y: 0,
    dx: 0,
    dy: 0,
    start: 0.7 + index * 1.8,
    fall: 1.5,
    rest: 0.8,
  }));
  function begin(meteor: Meteor, index: number, time: number) {
    const angle = (randomBetween(142, 149) * Math.PI) / 180;
    const distance = randomBetween(140, 230);
    Object.assign(meteor, {
      x: index === 0 ? randomBetween(380, 650) : randomBetween(1040, 1350),
      y: randomBetween(80, 320),
      dx: Math.cos(angle) * distance,
      dy: Math.sin(angle) * distance,
      start: time,
      fall: randomBetween(1.35, 1.8),
      rest: randomBetween(0.65, 0.95),
    });
  }
  meteors.forEach((meteor, index) => begin(meteor, index, meteor.start));
  return {
    update(time) {
      meteors.forEach((meteor, index) => {
        const age = time - meteor.start;
        if (age >= meteor.fall + meteor.rest) {
          begin(meteor, index, time + randomBetween(1.4, 2.2));
          meteor.node.style.opacity = "0";
          return;
        }
        meteor.node.style.opacity = age >= 0 ? "1" : "0";
        if (age < 0) return;
        const sx = size.width / 1440;
        const sy = size.height / 1024;
        const progress = clamp(age / meteor.fall);
        const light =
          smoothstep(age / 0.16) * smoothstep((meteor.fall - age) / 0.3);
        meteor.head.style.transform = `translate(${(meteor.x + meteor.dx * progress) * sx}px, ${(meteor.y + meteor.dy * progress) * sy}px)`;
        meteor.head.style.opacity = String(light * 0.68);
        meteor.segments.forEach((segment, segmentIndex) => {
          const fraction = segmentIndex / meteor.segments.length;
          const start = fraction * meteor.fall;
          if (age <= start) {
            segment.style.opacity = "0";
            return;
          }
          const drawnUntil = Math.min(
            age,
            ((segmentIndex + 1) / meteor.segments.length) * meteor.fall
          );
          const length = drawnUntil / meteor.fall - fraction;
          const dx = meteor.dx * length * sx;
          const dy = meteor.dy * length * sy;
          segment.style.width = Math.hypot(dx, dy) + "px";
          segment.style.transform = `translate(${(meteor.x + meteor.dx * fraction) * sx}px, ${(meteor.y + meteor.dy * fraction) * sy}px) rotate(${Math.atan2(dy, dx)}rad)`;
          const remaining = 1 - clamp((age - drawnUntil) / meteor.rest);
          segment.style.opacity = String(
            0.48 * smoothstep(remaining) * smoothstep(drawnUntil / 0.16)
          );
        });
      });
    },
  };
}
