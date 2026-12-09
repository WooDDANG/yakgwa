import type { CSSProperties } from "react";

export type DemoIconName =
  | "plane"
  | "pill"
  | "close"
  | "check"
  | "warning"
  | "arrow"
  | "camera"
  | "pin"
  | "scissors"
  | "user"
  | "moon"
  | "chevron"
  | "search"
  | "reset";

// 파일별 주소를 유지하므로 SVG 도형만 교체해도 모든 사용처가 함께 갱신된다.
export default function DemoIcon({
  name,
  size = 20,
  className = "",
}: {
  name: DemoIconName;
  size?: number;
  className?: string;
}) {
  const style: CSSProperties & { "--design-icon": string } = {
    width: size,
    height: size,
    "--design-icon": `url("${import.meta.env.BASE_URL}images/design/${name}.svg")`,
  };
  return (
    <span
      aria-hidden="true"
      style={style}
      className={`inline-block shrink-0 bg-current [mask:var(--design-icon)_center/contain_no-repeat] ${className}`}
    />
  );
}
