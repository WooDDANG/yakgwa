import { cloudArtwork } from "./skyArtwork";

const cloudSlots = Array.from({ length: 8 }, (_, index) => index);
const trailSegments = Array.from({ length: 24 }, (_, index) => index);

export default function HeroAtmosphere() {
  return (
    <>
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
