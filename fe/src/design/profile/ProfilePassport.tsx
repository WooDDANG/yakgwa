import type { ReactNode } from "react";
import DesignPattern from "../components/DesignPattern";

export default function ProfilePassport({
  children,
  side,
}: {
  children: ReactNode;
  side: "top" | "bottom";
}) {
  return (
    <section
      className={`relative isolate rounded-2xl bg-pass-navy px-4 mobile:px-2 ${side === "top" ? "pt-4 mobile:pt-2" : "pb-4 shadow-pass-modal mobile:pb-2"}`}
    >
      <DesignPattern tone="navy" />
      <div
        className={`relative min-h-[414px] rounded-2xl border border-solid border-pass-line bg-pass-panel px-8 mobile:min-h-0 mobile:px-4 ${side === "top" ? "pt-10 pb-[52px] after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-7 after:rounded-b-2xl after:bg-linear-to-t after:from-pass-bg after:to-transparent mobile:pt-6 mobile:pb-8" : "pt-[45px] pb-8 before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-6 before:rounded-t-2xl before:bg-linear-to-b before:from-pass-bg before:to-transparent mobile:pt-8 mobile:pb-6"}`}
      >
        {children}
      </div>
    </section>
  );
}
