import { useEffect, useRef } from "react";
import "./pouch-skeleton-motion.css";

export default function PouchSkeleton() {
  const pouchRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pouch = pouchRef.current;
    if (!pouch) return;
    function updateVisibility() {
      pouch!.dataset.pageVisible = String(!document.hidden);
    }
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    return () =>
      document.removeEventListener("visibilitychange", updateVisibility);
  }, []);
  return (
    <div
      ref={pouchRef}
      aria-hidden="true"
      className="pass-pouch-skeleton relative mx-auto box-border aspect-[16/19] w-full max-w-[320px] overflow-hidden rounded-[18px] border-[6px] border-solid border-white/90 bg-white shadow-pass"
    >
      <div className="absolute inset-0 rounded-xl bg-[conic-gradient(from_215deg_at_32%_62%,#f5f6f7_0deg,#fff_55deg,#eef0f2_120deg,#fff_185deg,#e4e7eb_250deg,#fafbfc_300deg,#f5f6f7_360deg)]" />
      <div className="pass-pouch-glow pointer-events-none absolute -inset-full origin-[44%_54%] bg-[conic-gradient(from_215deg_at_44%_54%,transparent_0deg,#dcdee1_70deg,transparent_125deg,#fff_180deg,transparent_235deg,#dcdee1_295deg,transparent_360deg)] opacity-45" />
      <div className="relative grid gap-1 px-[18px] pt-[18px]">
        <div className="pass-skeleton-bar h-7 w-48 max-w-full rounded-full bg-pass-fold" />
        <div className="pass-skeleton-bar h-5 w-20 rounded-full bg-pass-fold" />
        <div className="pass-skeleton-bar h-4 w-32 rounded-full bg-pass-fold" />
        <div className="pass-skeleton-bar h-6 w-[68px] rounded-full bg-pass-fold" />
      </div>
      <div className="absolute top-[62.5%] left-1/2 size-20 -translate-x-1/2 -translate-y-1/2 rounded-full bg-pass-fold blur-[2px]" />
    </div>
  );
}
