import { useId } from "react";
import StatusBadge from "../StatusBadge/StatusBadge";
import { FollowUpField, FollowUpState } from "./followUpFields";
import type {
  AssessmentResult,
  FollowUpAnswer,
  FollowUpQuestion as Question,
} from "../../features/assessment/types";

type Rule = AssessmentResult["medications"][number]["rules"][number];

type FollowUpQuestionProps = {
  question: Question;
  /** 질문 묶음의 이름(예: `<품목 이름> 추가 질문`, `여행 전체 추가 질문`) */
  label: string;
  /** 품목의 기준별 판정. 질문이 걸린 기준의 판정과 이유만 보여 준다. */
  rules: Rule[];
  /** 이 질문에 마지막으로 보낸 답 */
  answer: FollowUpAnswer | undefined;
  submitting: boolean;
  /** 정책 버전이 바뀌어 다시 판정한 결과에서 새로 생긴 질문이면 true */
  isNew?: boolean;
  /** 답을 보낸다. null이면 보낸 답(모름 포함)을 거둔다. */
  onAnswer: (answer: FollowUpAnswer | null) => void;
};

/**
 * BE가 요청한 추가 질문 하나. 질문 문구는 BE의 prompt를 글자 그대로 보여 주고 FE가 만들지 않는다.
 * 입력은 질문의 `kind`로 고르고, 나라별로 나누지 않는다.
 */
function FollowUpQuestion({
  question,
  label,
  rules,
  answer,
  submitting,
  isNew = false,
  onAnswer,
}: FollowUpQuestionProps) {
  const labelId = useId();
  const questionRules = rules.filter(({ id }) => question.ruleIds.includes(id));

  return (
    <div
      role="group"
      aria-label={label}
      className={`mt-3 grid gap-2 rounded-2xl bg-soft px-4 py-3 ${isNew ? "ring-2 ring-cyan" : ""}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span className="text-sm/normal font-semibold">
          {isNew && (
            <span className="mr-1.5 rounded bg-cyan px-1.5 py-0.5 text-xs/normal text-white">
              새 질문
            </span>
          )}
          <span id={labelId}>{question.prompt}</span>
        </span>
        <FollowUpState question={question} answer={answer} />
      </div>
      <FollowUpField
        question={question}
        answer={answer}
        labelId={labelId}
        submitting={submitting}
        onAnswer={onAnswer}
      />
      {questionRules.length > 0 && (
        <ul className="m-0 grid list-none gap-1 p-0">
          {questionRules.map((rule) => (
            <li key={rule.id} className="flex flex-wrap items-center gap-2">
              <StatusBadge status={rule.status} label={rule.displayLabel} />
              <span className="text-sm/normal text-secondary">
                {rule.reason}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default FollowUpQuestion;
