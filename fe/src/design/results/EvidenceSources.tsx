import type { ResultEvidence } from "./resultDetails";

export default function EvidenceSources({
  evidence,
}: {
  evidence: ResultEvidence[];
}) {
  if (!evidence.length)
    return <p className="m-0">연결된 공식 근거가 없어요.</p>;
  return evidence.map((source, index) => (
    <div
      key={index}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-3 not-first:mt-3 mobile:grid-cols-1 mobile:gap-y-1"
    >
      <p className="col-span-2 m-0 font-semibold text-pass-ink mobile:col-span-1">
        {source.title}
        {source.checkedOn && (
          <span className="font-normal text-pass-muted">
            {" "}
            · 확인일 {source.checkedOn}
          </span>
        )}
      </p>
      <div className="min-w-0 break-keep text-pass-muted [overflow-wrap:anywhere]">
        {(source.quote || source.translation) && (
          <div className="mt-1.5 grid gap-1 border-0 border-l-2 border-solid border-pass-blue/60 pl-2.5">
            {source.quote && (
              <blockquote className="m-0">{source.quote}</blockquote>
            )}
            {source.translation && <p className="m-0">{source.translation}</p>}
          </div>
        )}
      </div>
      <div className="text-right text-pass-ink">
        {source.url && /^https?:\/\//i.test(source.url) ? (
          <a
            href={source.url}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center whitespace-nowrap text-inherit no-underline hover:underline mobile:min-h-11"
            aria-label={source.title + " 원문 링크 (새 탭)"}
          >
            원문 링크 →
          </a>
        ) : (
          <span className="text-pass-muted">원문 주소 미제공</span>
        )}
      </div>
    </div>
  ));
}
