import type {
  ApplyMode,
  SourceCheck,
  SourceFinding,
} from "../../features/maintenance/types";
import { CurrentText, PreviousText } from "./WordDiff";

const statusTone: Record<string, string> = {
  changed: "bg-caution-bg text-caution",
  noise_only: "bg-soft text-secondary",
  baseline: "bg-mint text-teal",
  error: "bg-danger-bg text-danger",
};

const applyModeText: Record<ApplyMode, { label: string; tone: string }> = {
  DATA: { label: "데이터 수정", tone: "bg-mint text-teal" },
  CODE_REQUIRED: {
    label: "코드 수정 필요",
    tone: "bg-caution-bg text-caution",
  },
  CODE_PATCH: { label: "코드 수정안", tone: "bg-danger-bg text-danger" },
};

function meaningText({ meaningChanged }: SourceFinding) {
  if (meaningChanged === true) return "AI 판단: 규정의 뜻이 바뀜";
  if (meaningChanged === false) return "AI 판단: 뜻은 같음";
  return "AI가 판단하지 못함 · 사람 확인";
}

function Finding({ finding }: { finding: SourceFinding }) {
  const { previousText, currentText } = finding;
  return (
    <li className="grid gap-2 rounded-[12px] border border-solid border-border bg-white p-3 text-sm/normal">
      <p className="!m-0 flex flex-wrap items-center gap-2 text-xs/normal">
        <strong className="text-secondary">
          {finding.locator ?? "위치 모름"}
        </strong>
        <span className="rounded-full bg-soft px-2 py-0.5 font-semibold text-secondary">
          {meaningText(finding)}
        </span>
        {finding.applyMode && (
          <span
            className={`rounded-full px-2 py-0.5 font-semibold ${applyModeText[finding.applyMode].tone}`}
          >
            {applyModeText[finding.applyMode].label}
          </span>
        )}
      </p>
      {previousText !== null && currentText !== null ? (
        <>
          <p className="!m-0 !leading-normal !text-ink">
            <span className="mr-2 text-xs text-muted">이전</span>
            <PreviousText previous={previousText} current={currentText} />
          </p>
          <p className="!m-0 !leading-normal !text-ink">
            <span className="mr-2 text-xs text-muted">현재</span>
            <CurrentText previous={previousText} current={currentText} />
          </p>
        </>
      ) : currentText !== null ? (
        <p className="!m-0 !leading-normal !text-ink">
          <span className="mr-2 text-xs text-muted">새로 생김</span>
          {currentText}
        </p>
      ) : (
        <p className="!m-0 !leading-normal !text-ink">
          <span className="mr-2 text-xs text-muted">없어짐</span>
          <PreviousText previous={previousText ?? ""} current="" />
        </p>
      )}
      {finding.currentTextKo && (
        <p
          aria-label="한국어 번역"
          className="!m-0 border-0 border-l-4 border-solid border-teal pl-3 !leading-normal !text-secondary"
        >
          {finding.currentTextKo}
        </p>
      )}
      {finding.reason && (
        <p className="!m-0 !leading-normal">{finding.reason}</p>
      )}
      {finding.applyModeLabel && (
        <p className="!m-0 text-xs/normal !leading-normal !text-muted">
          {finding.applyModeLabel}
        </p>
      )}
    </li>
  );
}

function SourceSummary({ source }: { source: SourceCheck }) {
  return (
    <>
      <span
        className={`rounded-full px-2 py-0.5 text-xs/normal font-semibold ${statusTone[source.status ?? ""] ?? "bg-soft text-muted"}`}
      >
        {source.versionLabel}
      </span>
      <span className="font-semibold">
        {source.authority ?? source.sourceId}
      </span>
      <span className="text-xs/normal text-muted">{source.sourceId}</span>
      <span className="basis-full text-sm/normal text-secondary">
        {source.summary ?? source.statusLabel}
      </span>
    </>
  );
}

/** 실행이 공식 출처마다 원문을 어떻게 비교했는지. 바뀐 출처는 펼쳐 바뀐 구간을 읽고 나머지는 한 줄로 접는다. */
function SourceChecks({
  sources,
  overview,
}: {
  sources: SourceCheck[];
  overview: string | null;
}) {
  if (sources.length === 0) return null;
  return (
    <section aria-label="출처 점검" className="mt-6 grid gap-2">
      <h2 className="m-0 text-base/normal font-bold">출처 점검</h2>
      {overview && (
        <p className="!m-0 rounded-[12px] bg-soft p-3 text-sm/normal !leading-normal !text-secondary">
          {overview}
        </p>
      )}
      {sources.map((source) =>
        source.findings.length === 0 ? (
          <div
            key={source.sourceId}
            role="group"
            aria-label={`출처 ${source.sourceId}`}
            className="flex flex-wrap items-center gap-2 rounded-[12px] border border-solid border-border bg-soft px-3 py-2 text-muted"
          >
            <SourceSummary source={source} />
          </div>
        ) : (
          <details
            key={source.sourceId}
            open={source.status === "changed"}
            aria-label={`출처 ${source.sourceId}`}
            className="rounded-[12px] border border-solid border-border px-3 py-2"
          >
            <summary className="flex cursor-pointer flex-wrap items-center gap-2">
              <SourceSummary source={source} />
            </summary>
            <ul className="m-0 mt-3 grid list-none gap-2 p-0">
              {source.findings.map((finding, index) => (
                <Finding key={index} finding={finding} />
              ))}
            </ul>
          </details>
        )
      )}
    </section>
  );
}

export default SourceChecks;
