const waveClassName =
  "pass-pouch-wave absolute -inset-[60%] bg-[radial-gradient(ellipse_at_center,transparent_40%,#ffffff00_44%,#ffffff66_51%,#fff_57%,#ffffffcc_64%,#ffffff44_69%,transparent_76%)]";

export default function PouchMetalSurface() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl bg-[linear-gradient(135deg,#f8fafb_0%,#d2d7dd_18%,#fbfcfd_32%,#b8c0c9_47%,#edf0f3_56%,#fafbfc_70%,#c8cfd6_82%,#e5e9ed_100%)]">
      <div className="absolute inset-0 bg-[repeating-linear-gradient(0deg,#ffffff55_0px,#ffffff55_1px,transparent_1px,transparent_3px)] opacity-30 mix-blend-soft-light" />
      <div className={waveClassName + " opacity-50 blur-xl"} />
      <div className="absolute inset-0 [mask-image:radial-gradient(circle,#000_0.65px,transparent_0.9px)] [mask-size:4px_4px]">
        <div className={waveClassName} />
      </div>
      <div className="absolute inset-0 rounded-xl shadow-pass-metal-inset" />
    </div>
  );
}
