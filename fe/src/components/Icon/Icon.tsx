import type { CSSProperties } from "react";
import { iconSources } from "./iconSources";
import type { IconName } from "./iconSources";

export type { IconName } from "./iconSources";

type IconProps = {
  name: IconName;
  size?: number;
  className?: string;
};

function Icon({ name, size = 20, className = "" }: IconProps) {
  const style: CSSProperties & { "--icon-size": string; "--icon-url": string } =
    {
      "--icon-size": `${size}px`,
      "--icon-url": `url("${iconSources[name]}")`,
    };
  const baseClassName =
    "block h-(--icon-size) w-(--icon-size) shrink-0 object-contain";

  if (name === "pill") {
    return (
      <img
        className={`${baseClassName} ${className}`.trim()}
        src={iconSources[name]}
        alt=""
        aria-hidden="true"
        draggable={false}
        style={style}
      />
    );
  }

  return (
    <span
      className={`${baseClassName} bg-current [mask:var(--icon-url)_center/contain_no-repeat] ${className}`.trim()}
      style={style}
      aria-hidden="true"
    />
  );
}

export default Icon;
