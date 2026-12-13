import { ShaderGradient, ShaderGradientCanvas } from "@shadergradient/react";
import { landingGradient } from "./gradientSettings";
import FrameLoopGuard from "./FrameLoopGuard";
import ViewportCover from "./ViewportCover";

export default function ShaderCanvas({
  playing,
  onFailure,
}: {
  playing: boolean;
  onFailure: () => void;
}) {
  return (
    <ShaderGradientCanvas
      pixelDensity={1}
      fov={40}
      pointerEvents="none"
      lazyLoad={false}
      powerPreference="low-power"
      className="h-full w-full"
    >
      <FrameLoopGuard playing={playing} onFailure={onFailure} />
      <ViewportCover>
        <ShaderGradient {...landingGradient} animate={playing ? "on" : "off"} />
      </ViewportCover>
    </ShaderGradientCanvas>
  );
}
