import { randomBetween } from "./sceneTypes";
import type { SceneEffect, SceneSize } from "./sceneTypes";
import { cloudArtwork } from "./skyArtwork";

function randomArtwork() {
  return cloudArtwork[Math.floor(Math.random() * cloudArtwork.length)];
}

export function createCloudDrift(
  nodes: HTMLImageElement[],
  size: SceneSize
): SceneEffect {
  const clouds = nodes.map((node, index) => {
    const duration = randomBetween(240, 420);
    const artwork = randomArtwork();
    node.src = artwork.src;
    return {
      node,
      artwork,
      duration,
      startedAt: -((index + randomBetween(0, 0.45)) / nodes.length) * duration,
      widthRatio: randomBetween(0.42, 0.64),
      bottomRatio: randomBetween(0.1, 0.18),
      opacity: randomBetween(0.16, 0.3),
      width: 0,
    };
  });

  function resize() {
    clouds.forEach((cloud) => {
      const { node, artwork, widthRatio, bottomRatio, opacity } = cloud;
      cloud.width = Math.min(
        Math.max(300, size.width * widthRatio),
        size.height * 0.4 * artwork.aspectRatio
      );
      const height = cloud.width / artwork.aspectRatio;
      // 하단을 화면 밖으로 내리되 낮고 긴 구름도 일부는 보이게 한다.
      node.style.bottom =
        -Math.min(size.height * bottomRatio, height * 0.62) + "px";
      node.style.width = cloud.width + "px";
      node.style.opacity = String(opacity);
    });
  }

  resize();
  return {
    resize,
    update(time) {
      clouds.forEach((cloud) => {
        if (time - cloud.startedAt >= cloud.duration) {
          // 화면 밖에서만 이미지를 바꿔 구름의 형태가 도중에 바뀌지 않게 한다.
          cloud.startedAt = time;
          cloud.duration = randomBetween(240, 420);
          cloud.artwork = randomArtwork();
          cloud.node.src = cloud.artwork.src;
          resize();
        }
        const progress = (time - cloud.startedAt) / cloud.duration;
        cloud.node.style.transform = `translateX(${-cloud.width + progress * (size.width + cloud.width)}px)`;
      });
    },
  };
}
