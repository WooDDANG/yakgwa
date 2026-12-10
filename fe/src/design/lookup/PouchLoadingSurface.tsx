const waveClassName =
  "pass-pouch-wave absolute -inset-[60%] bg-[radial-gradient(ellipse_at_center,transparent_40%,#ffffff00_44%,#ffffff66_51%,#fff_57%,#ffffffcc_64%,#ffffff44_69%,transparent_76%)]";

export default function PouchLoadingSurface() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl bg-[#e9ecef]">
      <div className={waveClassName + " opacity-50 blur-xl"} />
      <div className="absolute inset-0 [mask-image:radial-gradient(circle,#000_0.65px,transparent_0.9px)] [mask-size:4px_4px]">
        <div className={waveClassName} />
      </div>
    </div>
  );
}
