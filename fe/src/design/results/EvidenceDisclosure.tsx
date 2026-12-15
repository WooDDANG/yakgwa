import { useId, useState } from "react";
import { textButtonClassName } from "../components/controlStyles";
import type { ResultReason } from "./resultDetails";

export default function EvidenceDisclosure({
  reason,
  tone,
}: {
  reason: ResultReason;
  tone: "prohibited" | "review";
}) {
  const [open, setOpen] = useState(true);
  const [notice, setNotice] = useState(false);
  const contentId = useId();
  const coral = tone === "prohibited";

  return (
    <div className="border-0 border-b border-solid border-[#dcdee2] last:border-b-0">
      <div className="grid min-h-12 grid-cols-[98px_minmax(0,1fr)] mobile:grid-cols-1">
        <div
          className={`flex min-w-0 flex-col justify-between text-center ${coral ? "bg-[#fce4dd] text-pass-deep-coral" : "bg-[#e1eef9] text-[#2e5388]"}`}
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
              className={`h-[5px] w-2 ${open ? "rotate-180" : ""}`}
            />
          </button>
        </div>
        <p className="m-0 min-w-0 px-4 py-1 text-[11px]/5 break-keep [overflow-wrap:anywhere] mobile:px-3 mobile:py-3 mobile:text-sm">
          {reason.description}
        </p>
      </div>
      <div
        id={contentId}
        hidden={!open}
        role="region"
        aria-label={`${reason.title} 근거`}
        className={`border border-solid bg-white px-4 py-1 text-[9px]/[15px] mobile:px-3 mobile:py-2 mobile:text-xs/5 ${coral ? "border-pass-coral text-pass-deep-coral" : "border-pass-blue text-[#2e5388]"}`}
      >
        {reason.evidence.length ? (
          reason.evidence.map((evidence, index) => (
            <div
              key={index}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-3 not-first:mt-3 mobile:grid-cols-1 mobile:gap-y-1"
            >
              <p className="col-span-2 m-0 font-semibold mobile:col-span-1">
                {evidence.title}
              </p>
              <blockquote className="m-0 min-w-0 break-keep [overflow-wrap:anywhere]">
                {evidence.quote}
              </blockquote>
              <div className="text-right">
                {evidence.url && /^https?:\/\//.test(evidence.url) ? (
                  <a
                    href={evidence.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center whitespace-nowrap text-inherit no-underline hover:underline mobile:min-h-11"
                    aria-label={`${evidence.title} 원문 링크 (새 탭)`}
                  >
                    원문 링크 →
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => setNotice(true)}
                    className={
                      textButtonClassName +
                      " border-0 bg-transparent p-0 text-inherit whitespace-nowrap hover:underline mobile:min-h-11"
                    }
                  >
                    원문 링크 →
                  </button>
                )}
              </div>
            </div>
          ))
        ) : (
          <p className="m-0">근거 자료를 준비하고 있어요.</p>
        )}
        {notice && (
          <p role="status" className="m-0 mt-1">
            예시 근거이며 실제 원문 링크는 준비 중이에요.
          </p>
        )}
      </div>
    </div>
  );
}
