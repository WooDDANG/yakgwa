import { randomBetween } from "./sceneTypes";
import type { SceneEffect } from "./sceneTypes";

type Star = {
  node: HTMLElement;
  large: boolean;
  x: number;
  y: number;
  birth: number;
  duration: number;
  rest: number;
  brightness: number;
};

// 샘플의 26개 풀을 재사용하고, 별이 사라진 때에만 위치를 바꾼다.
export function createStars(nodes: HTMLElement[]): SceneEffect {
  const stars: Star[] = nodes.map((node, index) => ({
    node,
    large: index < 4,
    x: 0,
    y: 0,
    birth: 0,
    duration: 1,
    rest: 1,
    brightness: 1,
  }));
  function begin(star: Star, birth: number) {
    const reservations = stars.filter((other) => other.large && other !== star);
    let x = 0;
    let y = 0;
    for (let attempt = 0; attempt < 48; attempt += 1) {
      x = randomBetween(3, 97);
      y = randomBetween(7, 72);
      const outsideMoon = Math.hypot((x - 79) * 14.4, (y - 24) * 10.24) > 120;
      const separated =
        !star.large ||
        reservations.every(
          (other) =>
            Math.hypot((x - other.x) * 14.4, (y - other.y) * 10.24) >= 180
        );
      if (outsideMoon && separated) break;
    }
    Object.assign(star, {
      x,
      y,
      birth,
      duration: randomBetween(star.large ? 5 : 2.8, star.large ? 8 : 6.8),
      rest: randomBetween(1, 3.8),
      brightness: randomBetween(star.large ? 0.6 : 0.25, 0.9),
    });
    const size = randomBetween(star.large ? 7 : 2, star.large ? 11 : 4);
    star.node.style.left = x + "%";
    star.node.style.top = y + "%";
    star.node.style.width = size + "px";
    star.node.style.height = size + "px";
    star.node.style.backgroundColor =
      Math.random() < 0.4 ? "#8fc0ea" : "#ffffff";
  }
  stars.forEach((star, index) => {
    begin(star, 0);
    star.birth =
      -star.duration *
      (star.large ? [0.4, 0.55, 0.1, 0.82][index] : Math.random());
  });
  return {
    update(time) {
      stars.forEach((star) => {
        let age = time - star.birth;
        if (age >= star.duration + star.rest) {
          begin(star, time);
          age = 0;
        }
        const brightness =
          age > 0 && age < star.duration
            ? star.brightness * Math.sin((Math.PI * age) / star.duration) ** 2
            : 0;
        star.node.style.opacity = brightness.toFixed(3);
      });
    },
  };
}
