import { smoothstep } from "./sceneTypes";
import type { SceneEffect, SceneSize } from "./sceneTypes";

export function createMoonClouds(nodes: HTMLElement[]): SceneEffect {
  return {
    update(time) {
      nodes.forEach((node, index) => {
        const duration = [31, 29, 27][index];
        const progress = ((time + 10 + index * 5) % (duration + 5)) / duration;
        const shown = progress <= 1;
        node.style.opacity = shown
          ? String(
              smoothstep(progress / 0.22) * smoothstep((1 - progress) / 0.28)
            )
          : "0";
        node.style.translate = Math.min(progress, 1) * 100 - 50 + "% 0";
      });
    },
  };
}

const cloudDesigns = [
  {
    speed: 3,
    points: [
      [0, 836],
      [300, 766],
      [652, 831],
      [1040, 760],
      [1440, 836],
    ],
  },
  {
    speed: 5,
    points: [
      [0, 893],
      [360, 840],
      [743, 888],
      [1090, 835],
      [1440, 893],
    ],
  },
  {
    speed: 8,
    points: [
      [0, 950],
      [430, 912],
      [834, 944],
      [1165, 911],
      [1440, 950],
    ],
  },
];

// 같은 외곽선을 세 주기 연결해 흐르는 면의 경계가 드러나지 않게 한다.
export function createLowerClouds(
  nodes: HTMLElement[],
  size: SceneSize
): SceneEffect {
  function resize() {
    nodes.forEach((node, index) => {
      const { points } = cloudDesigns[index];
      const sx = size.width / 1440;
      const sy = size.height / 1024;
      let outline = `M 0 ${points[0][1] * sy}`;
      for (let tile = 0; tile < 3; tile += 1) {
        for (let point = 1; point < points.length; point += 1) {
          const [previousX, previousY] = points[point - 1];
          const [nextX, nextY] = points[point];
          const handle = (nextX - previousX) * 0.4;
          const offset = tile * size.width;
          outline += ` C ${offset + (previousX + handle) * sx} ${previousY * sy} ${offset + (nextX - handle) * sx} ${nextY * sy} ${offset + nextX * sx} ${nextY * sy}`;
        }
      }
      outline += ` L ${size.width * 3} ${size.height} L 0 ${size.height} Z`;
      node.style.clipPath = `path("${outline}")`;
    });
  }
  resize();
  return {
    resize,
    update(time) {
      nodes.forEach((node, index) => {
        const offset =
          (((time * cloudDesigns[index].speed) % 1440) * size.width) / 1440;
        node.style.translate = offset + "px 0";
      });
    },
  };
}
