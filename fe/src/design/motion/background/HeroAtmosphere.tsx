import DemoIcon from "../../components/DemoIcon";

const stars = Array.from({ length: 26 }, (_, index) => index);
const meteorSegments = Array.from({ length: 32 }, (_, index) => index);
const flightSegments = Array.from({ length: 24 }, (_, index) => index);

// 장식 요소는 고정된 풀로 렌더링하고 시계가 위치와 밝기만 갱신한다.
export default function HeroAtmosphere() {
  return (
    <>
      {stars.map((index) => (
        <span
          key={"star-" + index}
          data-night-star={index}
          className={`absolute opacity-0 ${index < 4 ? "[clip-path:polygon(50%_0,61%_39%,100%_50%,61%_61%,50%_100%,39%_61%,0_50%,39%_39%)]" : "rounded-full"}`}
        />
      ))}
      {[0, 1].map((index) => (
        <div
          key={"meteor-" + index}
          data-night-meteor={index}
          className="absolute inset-0 opacity-0 motion-reduce:hidden"
        >
          {meteorSegments.map((segment) => (
            <span
              key={segment}
              data-meteor-segment
              className="absolute top-0 left-0 h-[1.5px] origin-left bg-[#dceeff] opacity-0"
            />
          ))}
          <span
            data-meteor-head
            className="absolute top-0 left-0 size-[3px] rounded-full bg-white opacity-0 shadow-[0_0_8px_#b8d9f4]"
          />
        </div>
      ))}
      {flightSegments.map((index) => (
        <span
          key={"trail-" + index}
          data-flight-segment
          className="absolute top-0 left-0 h-[2px] origin-left bg-[#8fc0ea] opacity-0 motion-reduce:hidden"
        />
      ))}
      <div
        data-night-plane
        className="absolute top-0 left-0 text-pass-coral will-change-transform"
      >
        <DemoIcon name="plane" size={56} />
      </div>
      <div
        data-night-lower-cloud
        className="absolute top-0 -left-full h-full w-[300%] bg-[#304d70] [clip-path:inset(100%_0_0)]"
      />
      <div
        data-night-lower-cloud
        className="absolute top-0 -left-full h-full w-[300%] bg-[#4a6280] [clip-path:inset(100%_0_0)]"
      />
      <div
        data-night-lower-cloud
        className="absolute top-0 -left-full h-full w-[300%] bg-pass-bg [clip-path:inset(100%_0_0)]"
      />
    </>
  );
}
