type Props = { part: "body" | "footer" | "edge"; patterned?: boolean };

export default function TicketSurface({ part, patterned = false }: Props) {
  const darkBackground = patterned
    ? "bg-pass-navy bg-[url('/images/design/pattern-navy.png')] bg-repeat"
    : "bg-linear-to-r from-pass-navy to-pass-midnight";
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 -z-10 ${part === "body" ? "rounded-t-[25px] bg-white" : "[mask-image:radial-gradient(circle_at_0_12px,transparent_8.75px,#000_9.25px),radial-gradient(circle_at_100%_12px,transparent_8.75px,#000_9.25px)] [mask-repeat:no-repeat] [mask-composite:intersect]"} ${part === "footer" ? "rounded-b-[25px]" : ""} ${part === "body" ? "" : darkBackground}`}
    />
  );
}
