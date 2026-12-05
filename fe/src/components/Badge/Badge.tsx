import type { ReactNode } from "react";

type BadgeProps = {
  children: ReactNode;
  variant?: "default" | "service";
  className?: string;
};

function Badge({ children, variant = "default", className = "" }: BadgeProps) {
  const typography =
    variant === "service"
      ? "text-[13px]/[14px] font-[350] tracking-[0.2px] mobile:text-xs/[1.4]"
      : "text-xs/normal font-semibold";

  return (
    <span
      className={`inline-block rounded-full bg-mint px-3 py-1 text-teal ${typography} ${className}`.trim()}
    >
      {children}
    </span>
  );
}

export default Badge;
