import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AssessmentReport from "./AssessmentReport";
import type {
  AssessmentResult,
  FollowUpAnswer,
  FollowUpQuestion,
} from "../../features/assessment/types";

// boolean·enum·date 질문과 여행 전체 질문(#282). 공통 fixture의 질문을 kind와 constraints만 보고
// 그리며, 나라나 필드 ID로 나누지 않는다.
const fixtures = import.meta.glob<AssessmentResult | FollowUpAnswer>(
  [
    "../../../../contracts/assessment/fixtures/result/valid/input-kinds.json",
    "../../../../contracts/assessment/fixtures/answer/valid/*.json",
  ],
  { eager: true, import: "default" }
);

function fixtureOf<T>(path: string) {
  const found = Object.entries(fixtures).find(([key]) => key.endsWith(path));
  if (!found) throw new Error(`fixture가 없습니다: ${path}`);
  return found[1] as T;
}

const fixture = fixtureOf<AssessmentResult>("result/valid/input-kinds.json");
type ValueAnswer<T> = { questionId: string; value: T };
const booleanFalse = fixtureOf<ValueAnswer<boolean>>(
  "answer/valid/boolean-false.json"
);
const enumAnswer = fixtureOf<ValueAnswer<string>>("answer/valid/enum.json");
const tripDate = fixtureOf<ValueAnswer<string>>("answer/valid/trip-date.json");
const [entryDate, hasPrescription, carryMethod] = fixture.questions;
const productName = fixture.medications[0].productName;

function renderReport(
  questions: FollowUpQuestion[] = fixture.questions,
  answers: FollowUpAnswer[] = []
) {
  const onAnswer = vi.fn();
  render(
    <AssessmentReport
      result={{ ...fixture, questions }}
      title="판정 결과"
      followUp={{ answers, submitting: false, error: "", onAnswer }}
    />
  );
  return onAnswer;
}

const tripStrip = () =>
  screen.getByRole("region", { name: "여행 전체 추가 질문" });
const medicationQuestions = () =>
  screen.getByRole("group", { name: `${productName} 추가 질문` });
const stateOf = (group: HTMLElement) =>
  within(group).getByRole("status").textContent;

describe("여행 전체 질문", () => {
  it("품목 카드가 아니라 품목 목록 위 한 줄에 보여 준다", () => {
    renderReport();

    const strip = tripStrip();
    expect(within(strip).getByText(entryDate.prompt)).toBeTruthy();
    const card = screen
      .getByRole("heading", { name: productName })
      .closest("li") as HTMLElement;
    expect(within(card).queryByText(entryDate.prompt)).toBeNull();
    expect(within(card).getByText(hasPrescription.prompt)).toBeTruthy();
    expect(
      strip.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("다시 판정해 새로 생긴 여행 전체 질문은 새 질문으로 표시한다", () => {
    render(
      <AssessmentReport
        result={fixture}
        title="판정 결과"
        followUp={{
          answers: [],
          submitting: false,
          error: "",
          newQuestionIds: [entryDate.questionId],
          onAnswer: vi.fn(),
        }}
      />
    );

    expect(within(tripStrip()).getByText("새 질문")).toBeTruthy();
    const card = screen
      .getByRole("heading", { name: productName })
      .closest("li") as HTMLElement;
    expect(within(card).queryByText("새 질문")).toBeNull();
  });

  it("여행 전체 질문이 없으면 줄을 만들지 않는다", () => {
    renderReport([hasPrescription]);

    expect(
      screen.queryByRole("region", { name: "여행 전체 추가 질문" })
    ).toBeNull();
  });
});

describe("date 질문", () => {
  it("날짜를 넣고 답변을 누르면 YYYY-MM-DD로 보낸다", () => {
    const onAnswer = renderReport([entryDate]);

    fireEvent.change(screen.getByLabelText(entryDate.prompt), {
      target: { value: tripDate.value },
    });
    fireEvent.click(within(tripStrip()).getByRole("button", { name: "답변" }));

    expect(onAnswer).toHaveBeenCalledWith(entryDate, tripDate);
  });

  it("날짜 없이 답변을 누르면 보내지 않고 안내한다", () => {
    const onAnswer = renderReport([entryDate]);

    fireEvent.click(within(tripStrip()).getByRole("button", { name: "답변" }));

    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("날짜를 입력하세요.");
  });

  it("답한 날짜를 질문 상태와 입력에 보여 준다", () => {
    renderReport([{ ...entryDate, state: "ANSWERED" }], [tripDate]);

    expect(stateOf(tripStrip())).toBe(tripDate.value);
    expect(
      (screen.getByLabelText(entryDate.prompt) as HTMLInputElement).value
    ).toBe(tripDate.value);
  });
});

describe("boolean 질문", () => {
  it("예·아니요 버튼을 누르면 true·false를 보낸다", () => {
    const onAnswer = renderReport([hasPrescription]);
    const group = medicationQuestions();

    fireEvent.click(within(group).getByRole("button", { name: "아니요" }));
    fireEvent.click(within(group).getByRole("button", { name: "예" }));

    expect(onAnswer.mock.calls).toEqual([
      [hasPrescription, booleanFalse],
      [hasPrescription, { ...booleanFalse, value: true }],
    ]);
  });

  it("false 답, 미응답, 모름을 질문 상태와 눌림으로 구분한다", () => {
    renderReport([{ ...hasPrescription, state: "ANSWERED" }], [booleanFalse]);
    let group = medicationQuestions();
    expect(stateOf(group)).toBe("아니요");
    expect(
      within(group)
        .getByRole("button", { name: "아니요" })
        .getAttribute("aria-pressed")
    ).toBe("true");
    expect(
      within(group)
        .getByRole("button", { name: "모름" })
        .getAttribute("aria-pressed")
    ).toBe("false");
    cleanup();

    renderReport([{ ...hasPrescription, state: "AWAITING_ANSWER" }]);
    group = medicationQuestions();
    expect(stateOf(group)).toBe("답변 대기");
    for (const name of ["예", "아니요", "모름"])
      expect(
        within(group).getByRole("button", { name }).getAttribute("aria-pressed")
      ).toBe("false");
    cleanup();

    renderReport(
      [{ ...hasPrescription, state: "DONT_KNOW" }],
      [{ questionId: hasPrescription.questionId, dontKnow: true }]
    );
    group = medicationQuestions();
    expect(stateOf(group)).toBe("모름");
    expect(
      within(group)
        .getByRole("button", { name: "아니요" })
        .getAttribute("aria-pressed")
    ).toBe("false");
  });
});

describe("enum 질문", () => {
  it("constraints.values 중 하나를 고르면 그 값을 보낸다", () => {
    const onAnswer = renderReport([carryMethod]);
    const select = screen.getByLabelText(carryMethod.prompt);

    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent)
    ).toEqual(["선택하세요", ...(carryMethod.constraints.values ?? [])]);
    fireEvent.change(select, { target: { value: enumAnswer.value } });

    expect(onAnswer).toHaveBeenCalledWith(carryMethod, enumAnswer);
  });

  it("고른 값을 질문 상태와 선택에 보여 준다", () => {
    renderReport([{ ...carryMethod, state: "ANSWERED" }], [enumAnswer]);

    expect(stateOf(medicationQuestions())).toBe(enumAnswer.value);
    expect(
      (screen.getByLabelText(carryMethod.prompt) as HTMLSelectElement).value
    ).toBe(enumAnswer.value);
  });
});

describe("모름", () => {
  it.each([
    ["date", entryDate],
    ["boolean", hasPrescription],
    ["enum", carryMethod],
  ])(
    "%s 질문도 모름으로 답하고, 모름 상태에서 다시 누르면 거둔다",
    (_kind, question) => {
      const onAnswer = renderReport([question]);
      fireEvent.click(screen.getByRole("button", { name: "모름" }));
      expect(onAnswer).toHaveBeenCalledWith(question, {
        questionId: question.questionId,
        dontKnow: true,
      });
      cleanup();

      const onCancel = renderReport(
        [{ ...question, state: "DONT_KNOW" }],
        [{ questionId: question.questionId, dontKnow: true }]
      );
      const pressed = screen.getByRole("button", { name: "모름" });
      expect(pressed.getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(pressed);

      expect(onCancel).toHaveBeenCalledWith(
        { ...question, state: "DONT_KNOW" },
        null
      );
    }
  );
});
