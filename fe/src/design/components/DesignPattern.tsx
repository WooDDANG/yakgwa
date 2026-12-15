const patternTones = {
  paper: "bg-pass-slate opacity-20",
  sky: "bg-white opacity-25",
  coral: "bg-pass-deep-coral opacity-40",
  blue: "bg-pass-midnight opacity-30",
  slate: "bg-pass-navy opacity-20",
  navy: "bg-pass-blue opacity-[0.18]",
} as const;

export default function DesignPattern({
  tone,
}: {
  tone: keyof typeof patternTones;
}) {
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 -z-10 rounded-[inherit] [mask-image:url('/images/design/pattern.svg')] [mask-mode:alpha] [mask-repeat:repeat] [mask-size:57px_56px] ${patternTones[tone]}`}
    />
  );
}
