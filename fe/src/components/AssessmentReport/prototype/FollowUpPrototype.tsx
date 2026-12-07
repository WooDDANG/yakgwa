// PROTOTYPE: 버리는 코드. main에 머지하지 않는다(prototype/fe-follow-up-renderer 브랜치 전용).
// 질문: 범용 추가 질문 렌더러(#281·#282), 판정 세션 409 재판정(#284), 판정 한계·적용 범위(#286)를
// 결과 화면에서 어떻게 보여 줄까? 메인 페이지 `/?prototype=follow-up&variant=A|B|C` 에서 세 변형을 비교한다.
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import StatusBadge from "../../StatusBadge/StatusBadge";
import PrototypeSwitcher, {
  useVariant,
} from "../../PrototypeSwitcher/PrototypeSwitcher";
import {
  applyAnswers,
  baseResult,
  coverageLabel,
} from "./mock";
import type {
  Coverage,
  ProtoAnswer,
  ProtoQuestion,
  ProtoResult,
} from "./mock";

type Answers = Record<string, ProtoAnswer>;

type VariantProps = {
  result: ProtoResult;
  answers: Answers;
  onAnswer: (questionId: string, answer: ProtoAnswer | null) => void;
  /** 409를 받은 상태. 새 정책 버전 */
  conflict: string | null;
  /** 409 뒤 재판정을 마친 직후. 이전 정책 버전 */
  rerunFrom: string | null;
  onRerun: () => void;
  newQuestionIds: string[];
};

const VARIANTS = [
  { key: "A", name: "카드 안에서 바로 답하기" },
  { key: "B", name: "질문 먼저, 한 번에 하나" },
  { key: "C", name: "결과 + 확인 필요 패널" },
];

const coverageTone: Record<Coverage["status"], string> = {
  REVIEWED: "bg-mint text-teal",
  PARTIAL: "bg-caution-bg text-caution",
  UNSUPPORTED: "bg-danger-bg text-danger",
  STALE: "bg-soft text-secondary",
};

// ───────────────────────── 입력 하나(종류별) ─────────────────────────

function QuestionField({
  question,
  answer,
  onAnswer,
  size,
}: {
  question: ProtoQuestion;
  answer: ProtoAnswer | undefined;
  onAnswer: VariantProps["onAnswer"];
  size: "compact" | "large";
}) {
  const answered = answer?.state === "ANSWERED" ? answer.value : undefined;
  const [text, setText] = useState(
    typeof answered === "string" ? answered : ""
  );
  const [error, setError] = useState("");
  const big = size === "large";
  const pill = `rounded-full border border-solid px-4 ${big ? "py-3 text-base" : "py-1.5 text-sm"} font-semibold`;
  const chosen = "border-teal bg-teal text-white";
  const idle = "border-border bg-white text-teal hover:bg-mint";

  const dontKnow = (
    <button
      type="button"
      className={`${pill} ${answer?.state === "DONT_KNOW" ? "border-secondary bg-secondary text-white" : "border-border bg-white text-secondary"}`}
      onClick={() =>
        onAnswer(
          question.questionId,
          answer?.state === "DONT_KNOW" ? null : { state: "DONT_KNOW" }
        )
      }
    >
      모름
    </button>
  );

  if (question.kind === "text") {
    return (
      <p
        role="status"
        className="m-0 rounded-xl border border-dashed border-caution bg-caution-bg px-3 py-2 text-sm text-caution"
      >
        확인 필요: 이 질문은 아직 화면에서 답할 수 없어요. 판정은 이 기준만
        보류돼요. (kind: <code>{question.kind}</code>)
      </p>
    );
  }

  if (question.kind === "boolean") {
    return (
      <div className="flex flex-wrap gap-2">
        {[
          { v: true, l: "예" },
          { v: false, l: "아니요" },
        ].map(({ v, l }) => (
          <button
            key={l}
            type="button"
            className={`${pill} ${big ? "min-w-28" : ""} ${answered === v ? chosen : idle}`}
            onClick={() =>
              onAnswer(question.questionId, { state: "ANSWERED", value: v })
            }
          >
            {l}
          </button>
        ))}
        {dontKnow}
      </div>
    );
  }

  if (question.kind === "enum") {
    const options = question.constraints?.options ?? [];
    if (big) {
      return (
        <div className="grid gap-2">
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              className={`rounded-2xl border border-solid px-4 py-3 text-left text-base font-semibold ${answered === o.value ? chosen : idle}`}
              onClick={() =>
                onAnswer(question.questionId, {
                  state: "ANSWERED",
                  value: o.value,
                })
              }
            >
              {o.label}
            </button>
          ))}
          <div>{dontKnow}</div>
        </div>
      );
    }
    return (
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={typeof answered === "string" ? answered : ""}
          onChange={(e) =>
            e.target.value &&
            onAnswer(question.questionId, {
              state: "ANSWERED",
              value: e.target.value,
            })
          }
          className="rounded-xl border border-solid border-border bg-white px-3 py-2 text-sm"
        >
          <option value="">선택하세요</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {dontKnow}
      </div>
    );
  }

  // quantity, date
  const isDate = question.kind === "date";
  function submit() {
    if (isDate) {
      if (!text) return setError("날짜를 고르세요.");
    } else if (!/^\d+(\.\d+)?$/.test(text.trim()) || Number(text) <= 0) {
      return setError("0보다 큰 수를 입력하세요.");
    }
    setError("");
    onAnswer(question.questionId, { state: "ANSWERED", value: text.trim() });
  }
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type={isDate ? "date" : "text"}
          inputMode={isDate ? undefined : "decimal"}
          min={question.constraints?.min}
          max={question.constraints?.max}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className={`rounded-xl border border-solid border-border bg-white px-3 ${big ? "w-44 py-3 text-base" : "w-32 py-2 text-sm"}`}
        />
        {question.constraints?.unit && (
          <span className="text-sm text-secondary">
            {question.constraints.unit}
          </span>
        )}
        <button type="button" className={`${pill} ${chosen}`} onClick={submit}>
          {big ? "다음" : "답변"}
        </button>
        {dontKnow}
      </div>
      {error && (
        <p role="alert" className="m-0 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function answerText(q: ProtoQuestion, a: ProtoAnswer | undefined) {
  if (!a) return "답변 대기";
  if (a.state === "DONT_KNOW") return "모름";
  if (typeof a.value === "boolean") return a.value ? "예" : "아니요";
  const option = q.constraints?.options?.find((o) => o.value === a.value);
  return `${option?.label ?? a.value}${q.constraints?.unit ? ` ${q.constraints.unit}` : ""}`;
}

function Disclaimer({ text }: { text: string }) {
  return (
    <p
      role="note"
      className="m-0 rounded-2xl bg-soft px-4 py-3 text-sm/[1.7] text-secondary"
    >
      {text}
    </p>
  );
}

function Header({ result, extra }: { result: ProtoResult; extra?: ReactNode }) {
  return (
    <header>
      <h2 className="m-0 text-2xl/normal font-bold">
        {result.destinationName} 입국 판정 결과
      </h2>
      <p className="m-0 mt-1 text-sm text-muted">
        검토일 {result.reviewedOn} · 정책 버전 {result.policyVersion}
      </p>
      {extra}
    </header>
  );
}

// ───────────────────────── 변형 A ─────────────────────────
// 지금 화면의 연장: 질문은 품목 카드 안에서 작게 답하고, 여행 전체 질문은 목록 위 한 줄.
// 판정 한계·적용 범위는 결과 맨 위 배너. 409는 결과 위 인라인 경고 → 자동 재판정 → 토스트.

function VariantA(p: VariantProps) {
  const { result, answers, onAnswer } = p;
  const trip = result.questions.filter((q) => q.medicationId === null);
  return (
    <section className="grid gap-5">
      <Header result={result} />

      {p.conflict && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border border-solid border-caution bg-caution-bg px-4 py-3 text-sm text-caution"
        >
          <span>
            판단 기준이 갱신됐어요(정책 버전 {p.conflict}). 입력한 답을 그대로
            두고 다시 판정할게요…
          </span>
          <AutoRun onRun={p.onRerun} />
        </div>
      )}
      {p.rerunFrom && (
        <div className="fixed top-24 right-6 z-40 rounded-2xl bg-ink px-4 py-3 text-sm text-white shadow-xl">
          새 기준으로 다시 판정했어요 ({p.rerunFrom} → {result.policyVersion})
        </div>
      )}

      <div className="rounded-2xl border border-solid border-caution bg-caution-bg/60 px-4 py-3 text-sm/[1.7] text-ink">
        <strong>이 판정이 다루는 범위</strong>:{" "}
        {result.scope.join(" · ")}.{" "}
        <span className="text-secondary">
          {result.unsupportedScope.join(", ")}은(는) 판정하지 않아요.
        </span>
        <div className="mt-2 flex flex-wrap gap-2">
          {result.coverage.map((c) => (
            <span
              key={c.area}
              title={c.note}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold ${coverageTone[c.status]}`}
            >
              {c.areaLabel}: {coverageLabel[c.status]}
            </span>
          ))}
        </div>
      </div>

      {trip.map((q) => (
        <div
          key={q.questionId}
          className={`flex flex-wrap items-center gap-3 rounded-2xl bg-soft px-4 py-3 ${p.newQuestionIds.includes(q.questionId) ? "ring-2 ring-cyan" : ""}`}
        >
          <span className="text-sm font-semibold">{q.prompt}</span>
          <QuestionField
            question={q}
            answer={answers[q.questionId]}
            onAnswer={onAnswer}
            size="compact"
          />
        </div>
      ))}

      <ul className="m-0 grid list-none gap-3 p-0">
        {result.medications.map((m) => {
          const qs = result.questions.filter(
            (q) => q.medicationId === m.medicationId
          );
          return (
            <li
              key={m.medicationId}
              className="rounded-[17px] border border-solid border-border bg-white p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="m-0 text-base font-semibold">{m.productName}</h3>
                <StatusBadge status={m.status} label={m.displayLabel} />
              </div>
              <p className="m-0 mt-2 text-sm text-secondary">{m.reason}</p>
              <p className="m-0 mt-1 text-sm">
                <strong>다음 행동</strong> {m.nextAction}
              </p>
              {qs.map((q) => (
                <div
                  key={q.questionId}
                  className={`mt-3 grid gap-2 rounded-2xl bg-soft px-4 py-3 ${p.newQuestionIds.includes(q.questionId) ? "ring-2 ring-cyan" : ""}`}
                >
                  <div className="flex flex-wrap justify-between gap-2 text-sm">
                    <span className="font-semibold">
                      {p.newQuestionIds.includes(q.questionId) && (
                        <span className="mr-1 rounded bg-cyan px-1.5 text-xs text-white">
                          새 질문
                        </span>
                      )}
                      {q.prompt}
                    </span>
                    <span className="text-xs text-secondary">
                      {answerText(q, answers[q.questionId])}
                    </span>
                  </div>
                  <QuestionField
                    question={q}
                    answer={answers[q.questionId]}
                    onAnswer={onAnswer}
                    size="compact"
                  />
                </div>
              ))}
            </li>
          );
        })}
      </ul>
      <Disclaimer text={result.disclaimer} />
    </section>
  );
}

function AutoRun({ onRun }: { onRun: () => void }) {
  useEffect(() => {
    const t = setTimeout(onRun, 1500);
    return () => clearTimeout(t);
  }, [onRun]);
  return <span className="animate-pulse font-semibold">재판정 중</span>;
}

// ───────────────────────── 변형 B ─────────────────────────
// 질문이 먼저: 결과 위에 '판정을 마치려면' 단계 카드가 한 번에 질문 하나를 크게 묻는다.
// 적용 범위는 질문 전에 '이 조건에 해당하나요?' 확인, 판정 한계는 결과 맨 아래 접이식.
// 409는 화면을 막는 확인 대화상자.

function VariantB(p: VariantProps) {
  const { result, answers, onAnswer } = p;
  const pending = result.questions.filter((q) => !answers[q.questionId]);
  const [step, setStep] = useState(0);
  const [skipped, setSkipped] = useState(false);
  const [scopeOk, setScopeOk] = useState(false);
  const current = pending[Math.min(step, pending.length - 1)];
  const total = result.questions.length;
  const done = total - pending.length;
  const showResults = skipped || pending.length === 0;
  const productOf = (q: ProtoQuestion) =>
    result.medications.find((m) => m.medicationId === q.medicationId)
      ?.productName ?? "여행 전체";

  return (
    <section className="grid gap-6">
      <Header result={result} />

      {p.conflict && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-ink/40">
          <div
            role="dialog"
            aria-modal="true"
            className="grid max-w-md gap-3 rounded-3xl bg-white p-6 shadow-2xl"
          >
            <h3 className="m-0 text-lg font-bold">판단 기준이 갱신됐어요</h3>
            <p className="m-0 text-sm text-secondary">
              답하는 동안 정책 버전이 {result.policyVersion} →{" "}
              {p.conflict}(으)로 바뀌었어요. 지금까지 답한 내용으로 새 기준에서
              다시 판정해요. 새 기준에 필요한 질문이 더 있을 수 있어요.
            </p>
            <button
              type="button"
              className="rounded-full bg-teal px-4 py-3 font-semibold text-white"
              onClick={p.onRerun}
            >
              새 기준으로 다시 판정
            </button>
          </div>
        </div>
      )}

      {!scopeOk ? (
        <div className="grid gap-3 rounded-3xl border-2 border-solid border-teal p-6">
          <h3 className="m-0 text-lg font-bold">먼저 확인해 주세요</h3>
          <p className="m-0 text-sm text-secondary">
            이 판정은 아래 경우에만 맞아요.
          </p>
          <ul className="m-0 grid gap-1 pl-5 text-base">
            {result.scope.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <p className="m-0 text-sm text-danger">
            {result.unsupportedScope.join(", ")}이면 이 결과를 쓰지 마세요.
          </p>
          <button
            type="button"
            className="justify-self-start rounded-full bg-teal px-5 py-3 font-semibold text-white"
            onClick={() => setScopeOk(true)}
          >
            네, 해당해요
          </button>
        </div>
      ) : (
        !showResults &&
        current && (
          <div className="grid gap-4 rounded-3xl border-2 border-solid border-teal p-6">
            <div className="flex items-center justify-between text-sm text-secondary">
              <span>
                판정을 마치려면 {pending.length}개만 더 답해 주세요
              </span>
              <span>
                {done}/{total}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-soft">
              <div
                className="h-full bg-teal"
                style={{ width: `${(done / total) * 100}%` }}
              />
            </div>
            <p className="m-0 text-xs font-semibold text-teal">
              {productOf(current)}
              {p.newQuestionIds.includes(current.questionId) && " · 새 질문"}
            </p>
            <h3 className="m-0 text-xl font-bold">{current.prompt}</h3>
            <QuestionField
              key={current.questionId}
              question={current}
              answer={answers[current.questionId]}
              onAnswer={(id, a) => {
                onAnswer(id, a);
                setStep(0);
              }}
              size="large"
            />
            <div className="flex justify-between text-sm">
              <button
                type="button"
                className="text-secondary underline"
                onClick={() => setStep((s) => (s + 1) % pending.length)}
              >
                이 질문 나중에
              </button>
              <button
                type="button"
                className="text-secondary underline"
                onClick={() => setSkipped(true)}
              >
                건너뛰고 결과 보기
              </button>
            </div>
          </div>
        )
      )}

      <div className={showResults ? "" : "pointer-events-none opacity-40"}>
        <h3 className="m-0 mb-3 text-base font-bold">
          {showResults ? "판정 결과" : "답하면 아래 결과가 확정돼요"}
        </h3>
        <ul className="m-0 grid list-none gap-2 p-0">
          {result.medications.map((m) => (
            <li
              key={m.medicationId}
              className="flex items-center justify-between gap-2 border-0 border-b border-solid border-border py-3"
            >
              <div>
                <p className="m-0 font-semibold">{m.productName}</p>
                <p className="m-0 text-sm text-secondary">{m.reason}</p>
              </div>
              <StatusBadge status={m.status} label={m.displayLabel} />
            </li>
          ))}
        </ul>
        {showResults && pending.length > 0 && (
          <button
            type="button"
            className="mt-3 text-sm text-teal underline"
            onClick={() => setSkipped(false)}
          >
            답하지 않은 질문 {pending.length}개 이어서 답하기
          </button>
        )}
      </div>

      <details className="rounded-2xl border border-solid border-border p-4">
        <summary className="cursor-pointer font-semibold">
          판정 범위와 한계
        </summary>
        <ul className="m-0 mt-3 grid list-none gap-2 p-0">
          {result.coverage.map((c) => (
            <li key={c.area} className="text-sm">
              <span
                className={`mr-2 rounded-full px-2 py-0.5 text-xs font-semibold ${coverageTone[c.status]}`}
              >
                {coverageLabel[c.status]}
              </span>
              <strong>{c.areaLabel}</strong> — {c.note}
            </li>
          ))}
        </ul>
      </details>
      <Disclaimer text={result.disclaimer} />
    </section>
  );
}

// ───────────────────────── 변형 C ─────────────────────────
// 2단: 왼쪽은 품목 판정 표, 오른쪽은 고정된 '확인이 필요해요' 체크리스트(모든 질문).
// 판정 한계는 제목 아래 영역별 표, 적용 범위는 제목 줄. 409는 상단 고정 띠 + 새 질문 표시.

function VariantC(p: VariantProps) {
  const { result, answers, onAnswer } = p;
  const [open, setOpen] = useState<string | null>(null);
  const groups = [
    { id: null as string | null, name: "여행 전체" },
    ...result.medications.map((m) => ({
      id: m.medicationId as string | null,
      name: m.productName,
    })),
  ]
    .map((g) => ({
      ...g,
      qs: result.questions.filter((q) => q.medicationId === g.id),
    }))
    .filter((g) => g.qs.length > 0);
  const remaining = result.questions.filter((q) => !answers[q.questionId]);

  return (
    <section className="grid gap-5">
      {(p.conflict || p.rerunFrom) && (
        <div className="sticky top-0 z-30 -mx-8 flex items-center justify-between gap-3 bg-ink px-8 py-3 text-sm text-white">
          {p.conflict ? (
            <>
              <span>
                정책 버전 {result.policyVersion} → {p.conflict} 갱신. 답한 내용
                그대로 다시 판정합니다.
              </span>
              <AutoRun onRun={p.onRerun} />
            </>
          ) : (
            <span>
              정책 버전 {p.rerunFrom} → {result.policyVersion}로 다시
              판정했어요. 새 질문 {p.newQuestionIds.length}개가 생겼어요.
            </span>
          )}
        </div>
      )}
      <Header
        result={result}
        extra={
          <p className="m-0 mt-1 text-sm text-ink">
            대상: {result.scope.join(" · ")}{" "}
            <span className="text-muted">
              (제외: {result.unsupportedScope.join(", ")})
            </span>
          </p>
        }
      />

      <table className="w-full border-collapse text-sm">
        <caption className="pb-2 text-left font-semibold">
          이 판정이 확인한 영역
        </caption>
        <tbody>
          {result.coverage.map((c) => (
            <tr key={c.area} className="border-0 border-t border-solid border-border">
              <th className="w-40 py-2 text-left font-semibold">{c.areaLabel}</th>
              <td className="w-28 py-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${coverageTone[c.status]}`}
                >
                  {coverageLabel[c.status]}
                </span>
              </td>
              <td className="py-2 text-secondary">{c.note}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="grid grid-cols-[1fr_340px] items-start gap-6 tablet:grid-cols-1">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="pb-2 font-normal">품목</th>
              <th className="pb-2 font-normal">판정</th>
              <th className="pb-2 font-normal">다음 행동</th>
            </tr>
          </thead>
          <tbody>
            {result.medications.map((m) => (
              <tr
                key={m.medicationId}
                className="border-0 border-t border-solid border-border align-top"
              >
                <td className="py-3 pr-3 font-semibold">{m.productName}</td>
                <td className="py-3 pr-3">
                  <StatusBadge status={m.status} label={m.displayLabel} />
                  <p className="m-0 mt-1 text-xs text-secondary">{m.reason}</p>
                </td>
                <td className="py-3">{m.nextAction}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <aside className="sticky top-20 grid gap-3 rounded-3xl bg-soft p-4">
          <h3 className="m-0 text-base font-bold">
            확인이 필요해요{" "}
            <span className="text-sm font-normal text-secondary">
              {remaining.length}개 남음
            </span>
          </h3>
          {groups.map((g) => (
            <div key={g.name} className="grid gap-1">
              <p className="m-0 text-xs font-semibold text-muted">{g.name}</p>
              {g.qs.map((q) => {
                const a = answers[q.questionId];
                const isOpen = open === q.questionId;
                return (
                  <div key={q.questionId} className="rounded-2xl bg-white">
                    <button
                      type="button"
                      onClick={() => setOpen(isOpen ? null : q.questionId)}
                      className="flex w-full items-start gap-2 px-3 py-2 text-left text-sm"
                    >
                      <span aria-hidden>
                        {a ? (a.state === "DONT_KNOW" ? "?" : "✓") : "○"}
                      </span>
                      <span className="flex-1">
                        {p.newQuestionIds.includes(q.questionId) && (
                          <span className="mr-1 rounded bg-cyan px-1.5 text-xs text-white">
                            NEW
                          </span>
                        )}
                        {q.prompt}
                        <span className="block text-xs text-muted">
                          {answerText(q, a)}
                        </span>
                      </span>
                    </button>
                    {isOpen && (
                      <div className="px-3 pb-3">
                        <QuestionField
                          question={q}
                          answer={a}
                          onAnswer={(id, ans) => {
                            onAnswer(id, ans);
                            setOpen(null);
                          }}
                          size="compact"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </aside>
      </div>
      <Disclaimer text={result.disclaimer} />
    </section>
  );
}

// ───────────────────────── 상태 패널 + 스위처 ─────────────────────────

function FollowUpPrototype() {
  const variant = useVariant(VARIANTS.map(({ key }) => key));
  const [version, setVersion] = useState<1 | 2>(1);
  const [answers, setAnswers] = useState<Answers>({});
  const [conflict, setConflict] = useState<string | null>(null);
  const [rerunFrom, setRerunFrom] = useState<string | null>(null);
  const result = applyAnswers(baseResult(version), answers);
  const previousIds = baseResult(1).questions.map((q) => q.questionId);
  const newQuestionIds =
    version === 2
      ? result.questions
          .map((q) => q.questionId)
          .filter((id) => !previousIds.includes(id))
      : [];

  function onAnswer(questionId: string, answer: ProtoAnswer | null) {
    setRerunFrom(null);
    setAnswers((prev) => {
      const next = { ...prev };
      if (answer) next[questionId] = answer;
      else delete next[questionId];
      return next;
    });
  }

  function onRerun() {
    setRerunFrom(baseResult(1).policyVersion);
    setConflict(null);
    setVersion(2);
  }

  const props: VariantProps = {
    result,
    answers,
    onAnswer,
    conflict,
    rerunFrom,
    onRerun,
    newQuestionIds,
  };

  return (
    <div className="rounded-[25px] border border-solid border-border bg-white p-8 shadow-card tablet:p-5">
      {variant === "A" && <VariantA {...props} />}
      {variant === "B" && <VariantB key={version} {...props} />}
      {variant === "C" && <VariantC {...props} />}

      <aside className="fixed bottom-24 left-4 z-50 w-80 rounded-2xl bg-ink/90 p-3 font-mono text-[11px] text-white shadow-2xl">
        <p className="m-0 mb-2 font-bold">PROTOTYPE 상태</p>
        <pre className="m-0 max-h-48 overflow-auto whitespace-pre-wrap">
          {JSON.stringify(
            {
              sessionId: result.sessionId,
              policyVersion: result.policyVersion,
              conflict409: conflict,
              answers,
            },
            null,
            1
          )}
        </pre>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={version === 2 || !!conflict}
            className="rounded bg-pink px-2 py-1 disabled:opacity-40"
            onClick={() => setConflict(baseResult(2).policyVersion)}
          >
            정책 버전 변경(409) 시뮬레이션
          </button>
          <button
            type="button"
            className="rounded bg-white/20 px-2 py-1"
            onClick={() => {
              setVersion(1);
              setAnswers({});
              setConflict(null);
              setRerunFrom(null);
            }}
          >
            초기화
          </button>
        </div>
      </aside>
      <PrototypeSwitcher variants={VARIANTS} />
    </div>
  );
}

export default FollowUpPrototype;
