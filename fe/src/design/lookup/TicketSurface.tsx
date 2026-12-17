import DesignPattern from "../components/DesignPattern";

type Props = { part: "body" | "footer" | "edge" };

export default function TicketSurface({ part }: Props) {
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 -z-10 ${part === "body" ? "rounded-t-[25px] bg-pass-panel" : "bg-pass-navy [mask-image:radial-gradient(circle_at_0_12px,transparent_8.75px,#000_9.25px),radial-gradient(circle_at_100%_12px,transparent_8.75px,#000_9.25px)] [mask-repeat:no-repeat] [mask-composite:intersect]"} ${part === "footer" ? "rounded-b-[25px]" : ""}`}
    >
      {part !== "body" && <DesignPattern tone="navy" />}
    </span>
  );
}
