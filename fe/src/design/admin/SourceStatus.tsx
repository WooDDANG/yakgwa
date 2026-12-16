import { sources } from "./adminData";
import { Ring } from "./AdminPrimitives";
import { useAdmin } from "./useAdmin";

export default function SourceStatus({
  detailed = false,
  filter = "all",
}: {
  detailed?: boolean;
  filter?: string;
}) {
  const { retrying, retrySource } = useAdmin();
  return (
    <div
      className={
        detailed
          ? "grid grid-cols-4 gap-4 max-[1100px]:grid-cols-2 mobile:grid-cols-1"
          : "grid grid-cols-2 gap-x-7 gap-y-8 mobile:grid-cols-1"
      }
    >
      {sources
        .filter((source) => filter === "all" || source.id === filter)
        .map((source) => {
          const retried = source.id === "tga" && retrying;
          const tone = retried ? "blue" : source.tone;
          const status = retried ? "재시도 중" : source.status;
          const toneText =
            tone === "coral"
              ? "text-pass-coral"
              : tone === "blue"
                ? "text-pass-blue"
                : "text-pass-navy";
          return (
            <article
              key={source.id}
              className={
                detailed
                  ? `min-w-0 rounded-2xl border border-solid p-4 ${tone === "coral" ? "border-pass-coral/40 bg-white" : "border-pass-bg bg-pass-pale"}`
                  : "min-w-0"
              }
            >
              <div className="flex items-center gap-3">
                <Ring
                  value={source.percent}
                  size={44}
                  tone={tone}
                  label={`${source.name} 동기화율 ${source.percent}%`}
                />
                <div className="min-w-0">
                  <h3 className={`m-0 text-[11px]/[1.5] font-bold ${toneText}`}>
                    {source.name}
                    {detailed && source.id !== "tga"
                      ? ` (${source.short})`
                      : ""}
                  </h3>
                  <p
                    className={`m-0 text-[10px] ${tone === "navy" ? "text-pass-slate" : toneText}`}
                  >
                    {status}
                  </p>
                </div>
              </div>
              {detailed && (
                <div
                  className={`mt-4 flex min-h-7 flex-wrap items-center justify-between gap-2 border-0 border-t border-solid pt-2 text-[10px] ${tone === "coral" ? "border-pass-coral/25" : "border-pass-bg"}`}
                >
                  <span
                    className={
                      tone === "coral" ? "text-pass-coral" : "text-pass-slate"
                    }
                  >
                    {retried ? "수집 요청 대기 중" : source.detail}
                  </span>
                  {source.id === "tga" ? (
                    <button
                      disabled={retrying}
                      onClick={retrySource}
                      className="rounded-full border-0 bg-pass-coral px-2.5 py-1 text-[10px] font-bold text-white disabled:cursor-default disabled:bg-pass-blue mobile:min-h-11"
                    >
                      {retrying ? "재시도 중" : "재시도"}
                    </button>
                  ) : (
                    <strong className={toneText}>{source.count}</strong>
                  )}
                </div>
              )}
            </article>
          );
        })}
    </div>
  );
}
