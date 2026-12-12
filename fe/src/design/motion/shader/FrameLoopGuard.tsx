import { useCallback, useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";

export default function FrameLoopGuard({
  playing,
  onFailure,
}: {
  playing: boolean;
  onFailure: () => void;
}) {
  const getState = useThree((state) => state.get);
  const setFrameloop = useThree((state) => state.setFrameloop);
  const invalidate = useThree((state) => state.invalidate);
  const failed = useRef(false);

  const fail = useCallback(() => {
    if (failed.current) return;
    failed.current = true;
    setFrameloop("never");
    onFailure();
  }, [onFailure, setFrameloop]);

  useEffect(() => {
    setFrameloop(playing ? "always" : "demand");
    invalidate();
  }, [playing, setFrameloop, invalidate]);

  useEffect(() => {
    const renderer = getState().gl;
    const previous = renderer.debug.onShaderError;
    renderer.debug.onShaderError = (context, program, vertex, fragment) => {
      console.error("ShaderGradient 셰이더를 컴파일하지 못했습니다.", {
        program: context.getProgramInfoLog(program),
        vertex: context.getShaderInfoLog(vertex),
        fragment: context.getShaderInfoLog(fragment),
      });
      previous?.(context, program, vertex, fragment);
      fail();
    };
    return () => {
      renderer.debug.onShaderError = previous;
    };
  }, [getState, fail]);

  // R3F의 명시적 렌더 우선순위로 프레임 오류도 포착한다.
  // React ErrorBoundary가 처리하지 못하는 WebGL 오류가 반복되지 않게 정리한다.
  useFrame(({ gl, scene, camera }) => {
    if (failed.current) return;
    try {
      gl.render(scene, camera);
    } catch (error) {
      console.error("ShaderGradient 배경을 그리지 못했습니다.", error);
      fail();
    }
  }, 1);

  return null;
}
