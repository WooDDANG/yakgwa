import DemoIcon from "../components/DemoIcon";

export default function PouchSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="mx-auto aspect-square w-full max-w-[440px] rounded-[20px] border-[8px] border-solid border-white bg-linear-to-br from-white to-pass-bg shadow-pass"
    >
      <div className="relative h-full rounded-xl border border-dashed border-pass-blue/50 p-5 mobile:p-4">
        <div className="flex items-start justify-between gap-5">
          <div className="w-1/2 space-y-2.5">
            <div className="pass-skeleton-bar h-7 w-full rounded-full bg-pass-bg" />
            <div className="pass-skeleton-bar h-5 w-2/3 rounded-full bg-pass-bg" />
            <div className="pass-skeleton-bar h-3.5 w-11/12 rounded-full bg-pass-bg" />
            <div className="pass-skeleton-bar mt-3 h-7 w-3/5 rounded-full bg-pass-bg" />
          </div>
          <span className="pt-6 text-[10px] font-bold text-pass-blue">
            NIGHT PASS
          </span>
        </div>
        <div className="absolute top-[62.5%] left-1/2 flex w-[48%] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-3 rounded-[18px] border-2 border-dashed border-pass-blue/40 bg-white/50 px-3 py-5">
          <DemoIcon name="pill" size={26} className="text-pass-blue/40" />
          <span className="text-center text-[11px] font-semibold leading-relaxed text-pass-muted">
            반입 기준을 확인하고 있어요…
          </span>
        </div>
        <span className="absolute right-5 bottom-5 text-sm font-bold tracking-wide text-pass-muted/60">
          YAK<span className="text-pass-coral/50">G</span>WA
        </span>
      </div>
    </div>
  );
}
