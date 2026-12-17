const waveClassName =
  "pass-pouch-wave absolute -inset-x-1/4 -top-3/4 h-[150%] bg-[radial-gradient(ellipse_60%_80%_at_50%_0%,transparent_40%,#ffffff66_47%,#fff_54%,#fff_61%,#ffffff88_69%,transparent_78%)]";

export default function PouchLoadingSurface() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl bg-pass-loading">
      <div className={waveClassName + " opacity-75 blur-md"} />
      <div className="absolute inset-0 [mask-image:radial-gradient(circle,#000_0.75px,transparent_1px)] [mask-size:4px_4px]">
        <div className={waveClassName} />
      </div>
    </div>
  );
}
