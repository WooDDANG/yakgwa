import { useLocation, useNavigate } from "react-router";
import { useState } from "react";
import type { FollowUpQuestion } from "../../features/assessment/types";
import { useDemo } from "../model/useDemo";

export default function FollowUpQuantityForm({
  question,
  onAnswered,
}: {
  question: FollowUpQuestion;
  onAnswered: () => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { answerFollowUps } = useDemo();
  const [dose, setDose] = useState("");
  const [sending, setSending] = useState(false);
  const amount = Number(dose);
  const validDose =
    dose.trim() !== "" &&
    Number.isFinite(amount) &&
    amount > (question.constraints.exclusiveMinimum ?? 0);

  return (
    <form
      className="mt-4 grid gap-2 rounded-xl border border-solid border-pass-blue/40 bg-pass-panel p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!validDose || sending) return;
        setSending(true);
        void answerFollowUps([
          { questionId: question.questionId, value: { amount } },
        ]).then((path) => {
          setSending(false);
          if (path) {
            onAnswered();
            if (path !== location.pathname)
              navigate(path, { replace: true, state: location.state });
          }
        });
      }}
    >
      <label className="text-sm/6 font-semibold text-pass-ink">
        {question.prompt}
        <span className="mt-2 flex items-center gap-2">
          <input
            type="text"
            inputMode="decimal"
            value={dose}
            onChange={(event) => setDose(event.target.value)}
            aria-label="1일 복용량"
            aria-invalid={dose !== "" && !validDose}
            className="h-10 w-24 rounded-lg border border-solid border-pass-line px-3 text-right text-sm aria-invalid:border-pass-coral"
          />
          {question.constraints.unit ?? question.unit}
        </span>
      </label>
      <button
        type="submit"
        disabled={!validDose || sending}
        className="min-h-10 rounded-full border-0 bg-pass-blue px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
      >
        {sending ? "다시 판정하는 중…" : "답하고 다시 판정하기"}
      </button>
    </form>
  );
}
