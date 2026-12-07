import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AssessmentReport from "../components/AssessmentReport/AssessmentReport";
import type {
  AssessmentResult,
  FollowUpAnswer,
} from "../features/assessment/types";

// 공통 fixture(contracts/assessment/fixtures, ADR-0009)를 FE가 그대로 읽는지 확인한다.
// BE는 같은 fixture를 Zod와 JSON Schema로 검증하므로, 여기서는 생성된 계약 타입으로 받아 화면에 쓴다.
const resultFixtures = import.meta.glob<AssessmentResult>(
  "../../../contracts/assessment/fixtures/result/valid/*.json",
  { eager: true, import: "default" }
);
const answerFixtures = import.meta.glob<FollowUpAnswer>(
  "../../../contracts/assessment/fixtures/answer/valid/*.json",
  { eager: true, import: "default" }
);

function answerFixture(name: string) {
  const answer = Object.entries(answerFixtures).find(([path]) =>
    path.endsWith(`/${name}.json`)
  )?.[1];
  if (!answer) throw new Error(`답 fixture가 없습니다: ${name}`);
  return answer;
}

describe("판정 계약 공통 fixture", () => {
  it("판정 결과 fixture가 있다", () => {
    expect(Object.keys(resultFixtures).length).toBeGreaterThan(0);
  });

  it.each(Object.entries(resultFixtures))(
    "판정 결과 %s를 화면에 보여 준다",
    (_path, result) => {
      render(
        <AssessmentReport
          result={result}
          title="판정 결과"
          followUp={{
            answers: [],
            submitting: false,
            error: "",
            onAnswer: () => {},
          }}
        />
      );

      for (const medication of result.medications) {
        const item = screen
          .getByRole("heading", { name: medication.productName })
          .closest("li");
        expect(item).not.toBeNull();
        expect(
          within(item as HTMLElement).getAllByText(medication.displayLabel)
            .length
        ).toBeGreaterThan(0);
      }
      for (const question of result.questions) {
        expect(screen.getByLabelText(question.prompt)).toBeTruthy();
      }
      expect(screen.getByRole("note").textContent).toBe(result.disclaimer);
      const banner = screen.getByRole("region", {
        name: "적용 범위와 판정 한계",
      });
      expect(banner.textContent).toContain(result.scope.included.join(" · "));
      expect(banner.textContent).toContain(result.scope.excluded);
      expect(within(banner).getAllByRole("listitem").length).toBe(
        result.coverage.areas.length
      );
    }
  );

  it("추가 질문에 답하면 질문의 constraints 단위를 붙여 답 fixture와 같은 모양으로 보낸다", () => {
    const result = Object.values(resultFixtures).find(
      ({ questions }) => questions.length > 0
    );
    if (!result)
      throw new Error("추가 질문이 있는 판정 결과 fixture가 없습니다");
    const question = result.questions[0];
    const onAnswer = vi.fn();
    render(
      <AssessmentReport
        result={result}
        title="판정 결과"
        followUp={{ answers: [], submitting: false, error: "", onAnswer }}
      />
    );

    const amount = answerFixture("amount-with-unit");
    fireEvent.change(screen.getByLabelText(question.prompt), {
      target: {
        value:
          "value" in amount && typeof amount.value === "object"
            ? String(amount.value.amount)
            : "",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "답변" }));
    fireEvent.click(screen.getByRole("button", { name: "모름" }));

    expect(onAnswer.mock.calls).toEqual([
      [question, { ...amount, questionId: question.questionId }],
      [
        question,
        { ...answerFixture("dont-know"), questionId: question.questionId },
      ],
    ]);
  });
});
