import { useId, useState } from "react";
import EvidenceSources from "./EvidenceSources";
import type { ResultReason } from "./resultDetails";

export default function EvidenceDisclosure({
  reason,
  tone,
}: {
  reason: ResultReason;
  tone: "prohibited" | "review";
}) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const coral = tone === "prohibited";

  return (
    <div className="border-0 border-b border-solid border-pass-details-line last:border-b-0">
      <div className="grid min-h-12 grid-cols-[148px_minmax(0,1fr)] mobile:grid-cols-1">
        <div
          className={`flex min-w-0 flex-col justify-between text-center ${coral ? "bg-pass-evidence-red text-pass-deep-coral" : "bg-pass-evidence-blue text-pass-label"}`}
        >
          <span className="px-2 py-1 text-[11px]/5 font-medium mobile:py-2 mobile:text-sm">
            {reason.title}
          </span>
          <button
            type="button"
            data-hover="none"
            aria-expanded={open}
            aria-controls={contentId}
            aria-label={`${reason.title} 근거 ${open ? "접기" : "펼치기"}`}
            onClick={() => setOpen((value) => !value)}
            className={`flex min-h-4 w-full items-center justify-center gap-1 rounded-t-lg border-0 px-2 py-0 text-[10px]/4 font-semibold text-white mobile:min-h-11 mobile:rounded-none mobile:text-xs ${coral ? "bg-pass-coral" : "bg-pass-blue"}`}
          >
            근거
            <img
              src="/images/design/results/evidence-chevron.svg"
              alt=""
              aria-hidden="true"
              className={`h-[5px] w-2 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
            />
          </button>
        </div>
        <p className="m-0 min-w-0 px-4 py-1 text-[11px]/5 break-keep [overflow-wrap:anywhere] mobile:px-3 mobile:py-3 mobile:text-sm">
          {reason.description}
        </p>
      </div>
      <div
        id={contentId}
        role="region"
        aria-label={`${reason.title} 근거`}
        aria-hidden={!open}
        inert={!open || undefined}
        className={`grid transition-[grid-template-rows,opacity] duration-250 ease-out motion-reduce:transition-none ${open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}
      >
        <div className="min-h-0 overflow-hidden">
          <div
            className={`border border-solid bg-pass-panel px-4 py-3 text-[11px]/[1.65] text-pass-muted mobile:px-3 mobile:py-2.5 mobile:text-xs/5 [&>div+div]:mt-3 [&>div+div]:border-0 [&>div+div]:border-t [&>div+div]:border-solid [&>div+div]:border-pass-line [&>div+div]:pt-3 ${coral ? "border-pass-coral" : "border-pass-blue"}`}
          >
            <EvidenceSources evidence={reason.evidence} />
          </div>
        </div>
      </div>
    </div>
  );
}
