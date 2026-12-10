export default function PouchMetalSurface() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl bg-[linear-gradient(135deg,#f8fafb_0%,#d2d7dd_18%,#fbfcfd_32%,#b8c0c9_47%,#edf0f3_56%,#fafbfc_70%,#c8cfd6_82%,#e5e9ed_100%)]">
      <div className="absolute inset-0 bg-[repeating-linear-gradient(0deg,#ffffff55_0px,#ffffff55_1px,transparent_1px,transparent_3px)] opacity-30 mix-blend-soft-light" />
      <div className="pass-pouch-sheen absolute -inset-y-1/3 -left-3/4 w-3/4 bg-[linear-gradient(90deg,transparent_0%,#66758a18_28%,#ffffff22_39%,#ffffffdd_48%,#fff_50%,#ffffff99_53%,#ffffff11_64%,#66758a22_75%,transparent_100%)]" />
      <div className="absolute inset-0 rounded-xl shadow-[inset_0_0_0_1px_#ffffff99,inset_0_1px_12px_#ffffff88]" />
    </div>
  );
}
