type Props = { part: "body" | "footer" | "edge" };

export default function TicketSurface({ part }: Props) {
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 -z-10 [mask-image:radial-gradient(circle_at_0_var(--ticket-notch-edge),transparent_9.5px,#000_10px),radial-gradient(circle_at_100%_var(--ticket-notch-edge),transparent_9.5px,#000_10px)] [mask-repeat:no-repeat] [mask-composite:intersect] ${part === "body" ? "rounded-t-[25px] bg-white [--ticket-notch-edge:100%]" : part === "footer" ? "rounded-b-[25px] bg-pass-navy [--ticket-notch-edge:0%]" : "bg-pass-navy [--ticket-notch-edge:0%]"}`}
    />
  );
}
