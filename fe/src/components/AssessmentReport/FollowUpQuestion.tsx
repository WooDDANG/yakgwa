import { useId, useState } from "react";
import type { FormEvent } from "react";
import StatusBadge from "../StatusBadge/StatusBadge";
import type {
  AssessmentResult,
  FollowUpAnswer,
  FollowUpQuestion as Question,
} from "../../features/assessment/types";

type Rule = AssessmentResult["medications"][number]["rules"][number];

type FollowUpQuestionProps = {
  question: Question;
  productName: string;
  /** 품목의 기준별 판정. 질문이 걸린 기준의 판정과 이유만 보여 준다. */
  rules: Rule[];
  /** 이 질문에 마지막으로 보낸 답 */
  answer: FollowUpAnswer | undefined;
  submitting: boolean;
  onAnswer: (answer: FollowUpAnswer) => void;
};

// 0보다 큰 수(소수 허용)만 답으로 받는다.
function parseAmount(text: string) {
  const trimmed = text.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const amount = Number(trimmed);
  return amount > 0 ? amount : null;
}

function answeredAmount(answer: FollowUpAnswer | undefined) {
  return answer && "value" in answer ? String(answer.value.amount) : "";
}

// 질문의 상태를 보여 준다. 판정 상태(displayLabel)와 다른, 질문 자체의 상태다.
function stateText(question: Question, answer: FollowUpAnswer | undefined) {
  if (question.state === "AWAITING_ANSWER") return "답변 대기";
  if (question.state === "DONT_KNOW") return "모름으로 답함";
  const amount = answeredAmount(answer);
  return amount ? `입력한 값 ${amount} ${question.unit}` : "답변함";
}

// BE가 요청한 추가 질문 하나. 질문 문구는 BE의 prompt를 그대로 쓰고 FE가 만들지 않는다.
function FollowUpQuestion({
  question,
  productName,
  rules,
  answer,
  submitting,
  onAnswer,
}: FollowUpQuestionProps) {
  const inputId = useId();
  const [amountText, setAmountText] = useState(() => answeredAmount(answer));
  const [error, setError] = useState("");
  const questionRules = rules.filter(({ id }) => question.ruleIds.includes(id));

  function submit(event: FormEvent) {
    event.preventDefault();
    const amount = parseAmount(amountText);
    if (amount === null) {
      setError("본인 1일 복용량은 0보다 큰 수로 입력해 주세요.");
      return;
    }
    setError("");
    onAnswer({ questionId: question.questionId, value: { amount } });
  }

  function dontKnow() {
    setError("");
    onAnswer({ questionId: question.questionId, dontKnow: true });
  }

  return (
    <form
      role="group"
      aria-label={`${productName} 추가 질문`}
      noValidate
      onSubmit={submit}
      className="mt-3 grid gap-2 rounded-2xl bg-soft px-4 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={inputId} className="text-sm/normal font-semibold">
          {question.prompt}
        </label>
        <span className="text-xs/normal text-secondary">
          {stateText(question, answer)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={inputId}
          type="text"
          inputMode="decimal"
          value={amountText}
          onChange={(event) => setAmountText(event.target.value)}
          className="w-28 rounded-xl border border-solid border-border bg-white px-3 py-2 text-sm/normal"
        />
        <span className="text-sm/normal text-secondary">{question.unit}</span>
        <button
          type="submit"
          disabled={submitting}
          className="rounded-full border border-solid border-teal bg-teal px-4 py-2 text-sm/normal font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          답변 제출
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={dontKnow}
          className="rounded-full border border-solid border-border bg-white px-4 py-2 text-sm/normal font-semibold text-teal disabled:cursor-not-allowed disabled:opacity-50"
        >
          모름
        </button>
      </div>
      {error && (
        <p className="m-0 text-sm/normal text-danger" role="alert">
          {error}
        </p>
      )}
      <ul className="m-0 grid list-none gap-1 p-0">
        {questionRules.map((rule) => (
          <li key={rule.id} className="flex flex-wrap items-center gap-2">
            <StatusBadge status={rule.status} label={rule.displayLabel} />
            <span className="text-sm/normal text-secondary">{rule.reason}</span>
          </li>
        ))}
      </ul>
    </form>
  );
}

export default FollowUpQuestion;
