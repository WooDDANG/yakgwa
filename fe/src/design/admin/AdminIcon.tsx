import type { CSSProperties } from "react";
export default function AdminIcon({
  name,
  size = 20,
  className = "",
}: {
  name: "arrow" | "chevron";
  size?: number;
  className?: string;
}) {
  const style: CSSProperties = {
    width: size,
    height: size,
    mask: `url("${import.meta.env.BASE_URL}images/design/admin/${name}.svg") center / contain no-repeat`,
  };
  return (
    <span
      aria-hidden="true"
      style={style}
      className={`inline-block shrink-0 bg-current ${className}`}
    />
  );
}
