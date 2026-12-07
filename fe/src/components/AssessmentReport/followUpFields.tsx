import { useState } from "react";
import type { FormEvent, JSX } from "react";
import type {
  FollowUpAnswer,
  FollowUpQuestion,
} from "../../features/assessment/types";

/** 질문 종류(kind)별 입력에 넘기는 값 */
export type FieldProps = {
  question: FollowUpQuestion;
  /** 이 질문에 마지막으로 보낸 답 */
  answer: FollowUpAnswer | undefined;
  /** 입력 이름. BE가 준 질문 문구를 가리킨다. */
  labelId: string;
  submitting: boolean;
  /** 답을 보낸다. null이면 보낸 답(모름 포함)을 거둔다. */
  onAnswer: (answer: FollowUpAnswer | null) => void;
};

/** 질문 종류 하나를 화면에 그리는 방법 */
type FieldRenderer = {
  Input: (props: FieldProps) => JSX.Element;
  /** 보낸 답을 질문 상태 자리에 보여 줄 글. 보여 줄 값이 없으면 null */
  answerText: (
    question: FollowUpQuestion,
    answer: FollowUpAnswer | undefined
  ) => string | null;
};

const pillClassName =
  "rounded-full border border-solid px-3 py-1.5 text-sm/normal font-semibold disabled:cursor-not-allowed disabled:opacity-50";

/**
 * 모든 질문 종류에 붙는 `모름` 버튼. 모름으로 답한 질문에서 다시 누르면 모름을 거둬
 * 답변 대기로 돌아간다. 눌림 여부는 BE가 돌려준 질문 상태를 따른다.
 */
function DontKnowButton({ question, submitting, onAnswer }: FieldProps) {
  const pressed = question.state === "DONT_KNOW";
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={submitting}
      onClick={() =>
        onAnswer(
          pressed ? null : { questionId: question.questionId, dontKnow: true }
        )
      }
      className={`${pillClassName} ${
        pressed
          ? "border-secondary bg-secondary text-white"
          : "border-border bg-white text-secondary"
      }`}
    >
      모름
    </button>
  );
}

function amountOf(answer: FollowUpAnswer | undefined) {
  return answer && "value" in answer ? answer.value : null;
}

// 수 하나(소수 허용)를 읽는다. 수가 아니면 null
function parseNumber(text: string) {
  const trimmed = text.trim();
  return /^-?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : null;
}

/**
 * quantity 질문: 숫자 입력 + 단위 + `답변`. 단위와 하한은 질문의 `constraints`만 따른다.
 * 하한이 없으면 답 계약이 받는 양수만 보낸다.
 */
function QuantityInput(props: FieldProps) {
  const { question, answer, labelId, submitting, onAnswer } = props;
  const { unit, exclusiveMinimum = 0 } = question.constraints;
  const [text, setText] = useState(() =>
    String(amountOf(answer)?.amount ?? "")
  );
  const [error, setError] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    const amount = parseNumber(text);
    if (amount === null || amount <= exclusiveMinimum) {
      setError(`${exclusiveMinimum}보다 큰 수를 입력하세요.`);
      return;
    }
    setError("");
    onAnswer({
      questionId: question.questionId,
      value: unit === undefined ? { amount } : { amount, unit },
    });
  }

  return (
    <form noValidate onSubmit={submit} className="grid gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          inputMode="decimal"
          aria-labelledby={labelId}
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="w-24 rounded-xl border border-solid border-border bg-white px-3 py-1.5 text-sm/normal"
        />
        {unit && <span className="text-sm/normal text-secondary">{unit}</span>}
        <button
          type="submit"
          disabled={submitting}
          className={`${pillClassName} border-teal bg-teal text-white`}
        >
          답변
        </button>
        <DontKnowButton {...props} />
      </div>
      {error && (
        <p className="m-0 text-sm/normal text-danger" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/**
 * 질문 종류별 입력. 새 종류(boolean·enum·date, #282)는 여기에 항목 하나를 더한다.
 * 항목이 없는 종류는 입력 없이 확인 필요 안내를 보여 준다.
 */
const fieldRenderers: Partial<Record<string, FieldRenderer>> = {
  quantity: {
    Input: QuantityInput,
    answerText: (question, answer) => {
      const value = amountOf(answer);
      if (!value) return null;
      const unit = value.unit ?? question.constraints.unit;
      return unit ? `${value.amount} ${unit}` : String(value.amount);
    },
  },
};

// 조회 기록에 남은 예전 질문처럼 계약 밖의 종류가 와도 깨지지 않도록 kind 문자열로 찾는다.
function rendererOf(question: FollowUpQuestion) {
  return fieldRenderers[question.kind as string];
}

/** 질문 종류에 맞는 입력. 화면에서 답할 수 없는 종류는 입력 없이 확인 필요 안내를 보여 준다. */
export function FollowUpField(props: FieldProps) {
  const renderer = rendererOf(props.question);
  if (renderer) return <renderer.Input {...props} />;
  return (
    <p className="m-0 rounded-xl border border-dashed border-caution bg-caution-bg px-3 py-2 text-sm/normal text-caution">
      확인 필요: 이 질문은 아직 화면에서 답할 수 없어요.
    </p>
  );
}

/** 질문 자체의 상태(답변 대기·모름·입력한 값). 판정 상태(displayLabel)와 다르다. */
export function FollowUpState({
  question,
  answer,
}: Pick<FieldProps, "question" | "answer">) {
  const text =
    question.state === "AWAITING_ANSWER"
      ? "답변 대기"
      : question.state === "DONT_KNOW"
        ? "모름"
        : (rendererOf(question)?.answerText(question, answer) ?? "답변함");
  return (
    <span role="status" className="text-xs/normal text-secondary">
      {text}
    </span>
  );
}
