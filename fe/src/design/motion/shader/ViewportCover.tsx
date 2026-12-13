import { useRef } from "react";
import type { ReactNode } from "react";
import { useFrame } from "@react-three/fiber";
import { Group, Vector3 } from "three";
import { landingGradient } from "./gradientSettings";

// ShaderGradient 2.4.20의 planeGeometry는 10×10이며 파동은 법선(Z) 방향이다.
// 가장 멀어지는 깊이까지 여유를 두고, 화면 비율에 맞게 X/Y만 확장한다.
const planeSize = 10;
const farthestPlane = new Vector3(0, 0, -landingGradient.uStrength * 2);
const overscan = 1.08;

export default function ViewportCover({ children }: { children: ReactNode }) {
  const groupRef = useRef<Group>(null);

  useFrame(({ camera, viewport }) => {
    const group = groupRef.current;
    if (!group) return;
    const visible = viewport.getCurrentViewport(camera, farthestPlane);
    group.scale.set(
      Math.max(1, (visible.width * overscan) / planeSize),
      Math.max(1, (visible.height * overscan) / planeSize),
      1
    );
  }, 0.5);

  return (
    <group ref={groupRef} name="landing-gradient-cover">
      {children}
    </group>
  );
}
