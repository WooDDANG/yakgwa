import type { CSSProperties } from "react";
import { cloudArtwork } from "./skyArtwork";

const cloudSlots = Array.from({ length: 8 }, (_, index) => index);
const trailSegments = Array.from({ length: 24 }, (_, index) => index);

// 고정 시드로 생성한 별 배치로 화면 재렌더 시 위치가 튀지 않으면서 무작위 반짝임을 표현한다.
const stars = Array.from({ length: 56 }, (_, index) => {
  const x = ((index * 37 + 11) % 94) + 3;
  const y = ((index * 53 + 7) % 94) + 3;
  const size = 1.5 + ((index * 19) % 4) * 0.5;
  const duration = 2.4 + ((index * 29) % 15) * 0.2;
  const delay = -(((index * 41) % 23) * 0.22);
  return { x, y, size, duration, delay };
});

export default function HeroAtmosphere() {
  return (
    <>
      {stars.map((star, index) => {
        const style: CSSProperties & {
          "--star-duration": string;
          "--star-delay": string;
        } = {
          left: `${star.x}%`,
          top: `${star.y}%`,
          width: `${star.size}px`,
          height: `${star.size}px`,
          "--star-duration": `${star.duration.toFixed(1)}s`,
          "--star-delay": `${star.delay.toFixed(2)}s`,
        };
        return (
          <span
            key={"star-" + index}
            style={style}
            className="landing-star absolute rounded-full bg-white"
          />
        );
      })}
      <span
        aria-hidden="true"
        className="landing-moon-halo pointer-events-none absolute top-[calc(26.4%-150px)] left-[calc(79%-150px)] size-[300px] rounded-full mobile:top-[calc(19%-85px)] mobile:left-[calc(80%-85px)] mobile:size-[170px]"
      />
      <img
        src="/images/design/sky/moon.png"
        alt=""
        draggable={false}
        className="absolute top-[calc(26.4%-270px)] left-[calc(79%-270px)] h-[540px] w-[540px] max-w-none mobile:top-[calc(19%-150px)] mobile:left-[calc(80%-150px)] mobile:h-[300px] mobile:w-[300px]"
      />
      {trailSegments.map((index) => (
        <span
          key={"trail-" + index}
          data-flight-segment
          className="absolute top-0 left-0 h-[2px] origin-left bg-pass-light-sky opacity-0 motion-reduce:hidden"
        />
      ))}
      <img
        data-night-plane
        src="/images/design/sky/airplane.svg"
        alt=""
        draggable={false}
        className="absolute top-0 left-0 size-[102px] max-w-none will-change-transform mobile:size-16"
      />
      {cloudSlots.map((index) => (
        <img
          key={index}
          data-night-cloud
          src={cloudArtwork[index % cloudArtwork.length].src}
          alt=""
          draggable={false}
          className="absolute bottom-0 left-0 h-auto w-[48vw] max-w-none opacity-0 grayscale will-change-transform"
        />
      ))}
    </>
  );
}
