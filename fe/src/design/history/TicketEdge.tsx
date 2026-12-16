import type { ReactNode } from "react";
import DesignPattern from "../components/DesignPattern";

const edgeMasks = {
  top: "[mask-image:radial-gradient(circle_at_50%_0,transparent_6px,#000_6.5px),radial-gradient(circle_at_0_0,transparent_9px,#000_9.5px),radial-gradient(circle_at_100%_0,transparent_9px,#000_9.5px)]",
  bottom:
    "[mask-image:radial-gradient(circle_at_50%_100%,transparent_6px,#000_6.5px),radial-gradient(circle_at_0_100%,transparent_9px,#000_9.5px),radial-gradient(circle_at_100%_100%,transparent_9px,#000_9.5px)]",
} as const;

export default function TicketEdge({
  side,
  blue,
  children,
}: {
  side: keyof typeof edgeMasks;
  blue: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      aria-hidden={side === "bottom" ? true : undefined}
      className={[
        "relative isolate shrink-0 text-white",
        // 중앙의 홈 간격과 양 끝 모서리 절취를 각각 유지한다.
        "[mask-size:35.5px_100%,100%_100%,100%_100%]",
        "[mask-position:calc(50%_-_17.75px)_0,0_0,0_0]",
        "[mask-repeat:repeat-x,no-repeat,no-repeat] [mask-composite:intersect]",
        edgeMasks[side],
        blue ? "bg-pass-blue" : "bg-pass-navy",
        side === "top" ? "flex h-[51px] items-center justify-center" : "h-5",
      ].join(" ")}
    >
      <DesignPattern tone={blue ? "sky" : "navy"} />
      {children}
    </div>
  );
}
