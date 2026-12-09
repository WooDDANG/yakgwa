import { useRef } from "react";
import DemoIcon from "./DemoIcon";
import HeroAtmosphere from "../motion/background/HeroAtmosphere";
import { useNightMotion } from "../motion/background/useNightMotion";

export default function NightScene({
  hero = false,
  className = "",
}: {
  hero?: boolean;
  className?: string;
}) {
  const sceneRef = useRef<HTMLDivElement>(null);
  useNightMotion(sceneRef, hero);

  return (
    <div
      ref={sceneRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
    >
      {hero ? (
        <HeroAtmosphere />
      ) : (
        <>
          <span className="absolute top-[14%] left-[17%] size-1 rounded-full bg-[#9ac5e6]" />
          <span className="absolute top-[11%] left-[52%] size-1 rounded-full bg-[#9ac5e6]" />
          <span className="absolute top-[23%] left-[34%] size-[3px] rounded-full bg-white/70" />
          <span className="absolute top-[19%] right-[34%] size-[3px] rounded-full bg-white/60" />
          <span className="absolute top-[17%] left-[12%] h-px w-[11%] -rotate-[35deg] bg-linear-to-r from-transparent to-white/90" />
        </>
      )}
      <div
        className={`absolute rounded-full bg-[#f5f7fa] shadow-[0_0_90px_30px_#d5e3f220] ${hero ? "top-[17%] right-[15%] size-[146px] mobile:top-[13%] mobile:right-[9%] mobile:size-20" : "top-[20%] right-[24%] size-14"}`}
      >
        <span className="absolute top-[25%] left-[24%] size-[22%] rounded-full bg-pass-bg" />
        <span className="absolute right-[22%] bottom-[24%] size-[28%] rounded-full bg-[#b4d5f2]" />
        <span
          data-night-cloud={hero ? "" : undefined}
          className="absolute top-[15%] -left-[60%] h-[10%] w-[85%] rounded-full bg-pass-blue/55"
        />
        <span
          data-night-cloud={hero ? "" : undefined}
          className="absolute right-[-25%] bottom-[23%] h-[12%] w-[100%] rounded-full bg-pass-night/80"
        />
        {hero && (
          <span
            data-night-cloud
            className="absolute bottom-[14%] -left-[8%] h-[9%] w-[74%] rounded-full bg-[#8fc0ea]/65"
          />
        )}
      </div>
      {!hero && (
        <>
          <div className="absolute top-[44%] left-[4%] h-[80%] w-[78%] -rotate-[12deg] rounded-[50%] border-0 border-t-2 border-dashed border-[#88bbdf]/75" />
          <div className="absolute top-[37%] left-[48%] text-pass-coral">
            <DemoIcon name="plane" size={28} />
          </div>
          <div className="absolute -bottom-[32%] -left-[8%] h-[58%] w-[75%] rounded-[50%_50%_0_0] bg-[#304d70]" />
          <div className="absolute -right-[10%] -bottom-[30%] h-[58%] w-[78%] rounded-[50%_50%_0_0] bg-[#304d70]" />
        </>
      )}
    </div>
  );
}
