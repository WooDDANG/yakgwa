import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { japan, jsonResponse, korea, onApi, requestsTo } from "../test/apiMock";
import { assessmentResult, mhlwEvidence } from "../test/assessmentFixtures";
import { renderApp, searchFor, tylenol } from "../test/render";

const questionId = `medication.dailyDose:${tylenol.medicationId}`;
const prompt = "하루에 몇 tablet을 복용하나요?";

type QuestionState = "AWAITING_ANSWER" | "ANSWERED" | "DONT_KNOW";

/** BE가 Input Registry 필드(`medication.dailyDose`)에서 만든 quantity 추가 질문 */
function dailyDoseQuestion(
  state: QuestionState,
  overrides: Record<string, unknown> = {}
) {
  return {
    questionId,
    fieldId: "medication.dailyDose",
    kind: "quantity",
    medicationId: tylenol.medicationId,
    ruleIds: ["jp-rx-days-supply"],
    unit: "tablet",
    constraints: { unit: "tablet", exclusiveMinimum: 0 },
    state,
    prompt,
    ...overrides,
  };
}

// 며칠분 기준이 질문 상태에 따라 판정과 이유를 바꾸고, 성분 총량 기준은 그대로인 BE 응답
function followUpResult(
  state: QuestionState,
  daysSupply: { status: string; displayLabel: string; reason: string },
  question: Record<string, unknown> = dailyDoseQuestion(state)
) {
  const quantityRule = {
    id: "jp-paracetamol-limit",
    type: "quantity_limit",
    parameters: {},
    targetType: "INGREDIENTS",
    targetMedicationClass: null,
    targetIngredientIds: ["paracetamol"],
    evidence: [mhlwEvidence],
    status: "NO_RESTRICTION_FOUND",
    displayLabel: "제한 미발견",
    reason: "성분 총량이 기준 이하입니다.",
  };
  const daysRule = {
    id: "jp-rx-days-supply",
    type: "days_supply_limit",
    parameters: {},
    targetType: "MEDICATION_CLASS",
    targetMedicationClass: "PRESCRIPTION",
    targetIngredientIds: [],
    evidence: [mhlwEvidence],
    ...daysSupply,
  };
  const [first] = assessmentResult().medications;
  return assessmentResult({
    medications: [
      {
        ...first,
        status: daysSupply.status,
        displayLabel: daysSupply.displayLabel,
        reason: "기준별 판정을 확인하세요.",
        rules: [quantityRule, daysRule],
      },
    ],
    counts: {
      PROHIBITED: 0,
      UNKNOWN: daysSupply.status === "UNKNOWN" ? 1 : 0,
      APPROVAL_REQUIRED: daysSupply.status === "APPROVAL_REQUIRED" ? 1 : 0,
      NO_RESTRICTION_FOUND:
        daysSupply.status === "NO_RESTRICTION_FOUND" ? 1 : 0,
    },
    ingredientTotals: [
      {
        whoInn: "paracetamol",
        amount: "30000",
        unit: "mg",
        knownSubtotal: "30000",
        contributions: [
          { medicationId: tylenol.medicationId, amount: "30000", unit: "mg" },
        ],
      },
    ],
    questions: [question],
  });
}

const awaiting = followUpResult("AWAITING_ANSWER", {
  status: "UNKNOWN",
  displayLabel: "판단 보류",
  reason: "본인 1일 복용량에 답하면 며칠분을 확인할 수 있습니다.",
});

async function lookupWithQuantity() {
  onApi("GET /api/medications", () => jsonResponse({ medications: [tylenol] }));
  renderApp();
  await screen.findByRole("combobox", { name: "도착 국가" });
  searchFor("타이레놀");
  fireEvent.click(
    await screen.findByRole("option", { name: `${tylenol.productName} 추가` })
  );
  fireEvent.change(
    screen.getByRole("spinbutton", { name: `${tylenol.productName} 수량` }),
    { target: { value: "60" } }
  );
  fireEvent.click(screen.getByRole("button", { name: "조회" }));
  return screen.findByRole("group", {
    name: `${tylenol.productName} 추가 질문`,
  });
}

function amountInput(question: HTMLElement) {
  return within(question).getByRole("textbox", {
    name: prompt,
  }) as HTMLInputElement;
}

function answer(question: HTMLElement, value: string) {
  fireEvent.change(amountInput(question), { target: { value } });
  fireEvent.click(within(question).getByRole("button", { name: "답변" }));
}

/** 질문 오른쪽 위의 질문 상태(답변 대기·모름·입력한 값) */
function stateOf(question: HTMLElement) {
  return within(question).getByRole("status").textContent;
}

function dontKnowButton(question: HTMLElement) {
  return within(question).getByRole("button", { name: "모름" });
}

test("최초 요청에서 받은 추가 질문을 해당 품목 아래에 답변 대기로 보여 주고 기준별 이유를 함께 보여 준다", async () => {
  onApi("POST /api/assessments", () => jsonResponse(awaiting));

  const question = await lookupWithQuantity();

  const product = screen
    .getByRole("heading", { name: tylenol.productName })
    .closest("li")!;
  expect(product.contains(question)).toBe(true);
  expect(amountInput(question).value).toBe("");
  expect(within(question).getByText("tablet")).toBeTruthy();
  expect(stateOf(question)).toBe("답변 대기");
  expect(question.textContent).toContain(
    "본인 1일 복용량에 답하면 며칠분을 확인할 수 있습니다."
  );
  expect(within(question).getByText("판단 보류")).toBeTruthy();
  expect(dontKnowButton(question).getAttribute("aria-pressed")).toBe("false");
});

function answersOf(index: number) {
  return (
    requestsTo("POST /api/assessments")[index].body as { answers?: unknown }
  ).answers;
}

function currentQuestion() {
  return screen.getByRole("group", {
    name: `${tylenol.productName} 추가 질문`,
  });
}

test("본인 1일 복용량을 답하면 질문의 constraints 단위와 함께 약 목록·수량과 다시 판정해 입력한 값과 갱신된 판정을 보여 주고, 다시 고칠 수 있다", async () => {
  onApi("POST /api/assessments", ({ body }) => {
    const answers = (body as { answers?: { value?: { amount: number } }[] })
      .answers;
    const amount = answers?.[0]?.value?.amount;
    if (amount === undefined) return jsonResponse(awaiting);
    return jsonResponse(
      amount === 1.5
        ? followUpResult("ANSWERED", {
            status: "APPROVAL_REQUIRED",
            displayLabel: "조건 확인",
            reason: "며칠분이 기준을 넘습니다.",
          })
        : followUpResult("ANSWERED", {
            status: "NO_RESTRICTION_FOUND",
            displayLabel: "제한 미발견",
            reason: "며칠분이 기준 이하입니다.",
          })
    );
  });
  const question = await lookupWithQuantity();

  answer(question, "1.5");

  await waitFor(() => expect(stateOf(currentQuestion())).toBe("1.5 tablet"));
  expect(requestsTo("POST /api/assessments")[1].body).toEqual({
    destination: "JP",
    medications: [
      { medicationId: tylenol.medicationId, quantity: 60, unit: "tablet" },
    ],
    answers: [{ questionId, value: { amount: 1.5, unit: "tablet" } }],
  });
  expect(currentQuestion().textContent).toContain("며칠분이 기준을 넘습니다.");
  expect(within(currentQuestion()).getByText("조건 확인")).toBeTruthy();
  expect(amountInput(currentQuestion()).value).toBe("1.5");

  // 답한 질문도 다시 고쳐 제출할 수 있다.
  answer(currentQuestion(), "2");

  await waitFor(() =>
    expect(currentQuestion().textContent).toContain("며칠분이 기준 이하입니다.")
  );
  expect(answersOf(2)).toEqual([
    { questionId, value: { amount: 2, unit: "tablet" } },
  ]);
  expect(stateOf(currentQuestion())).toBe("2 tablet");
});

test("모름으로 답하면 며칠분 기준만 판단 보류와 그 이유를 보여 주고 성분 총량과 다른 기준의 판정·근거는 그대로 보여 준다", async () => {
  onApi("POST /api/assessments", ({ body }) =>
    jsonResponse(
      (body as { answers?: unknown }).answers
        ? followUpResult("DONT_KNOW", {
            status: "UNKNOWN",
            displayLabel: "판단 보류",
            reason:
              "본인 1일 복용량을 알 수 없어 며칠분 기준을 판단 보류합니다.",
          })
        : awaiting
    )
  );
  const question = await lookupWithQuantity();

  fireEvent.click(dontKnowButton(question));

  await waitFor(() => expect(stateOf(currentQuestion())).toBe("모름"));
  expect(dontKnowButton(currentQuestion()).getAttribute("aria-pressed")).toBe(
    "true"
  );
  expect(answersOf(1)).toEqual([{ questionId, dontKnow: true }]);
  expect(currentQuestion().textContent).toContain(
    "본인 1일 복용량을 알 수 없어 며칠분 기준을 판단 보류합니다."
  );
  expect(within(currentQuestion()).getByText("판단 보류")).toBeTruthy();

  const totals = screen.getByRole("region", { name: "성분별 합계" });
  expect(totals.textContent).toContain("총량 30000 mg");
  const product = screen
    .getByRole("heading", { name: tylenol.productName })
    .closest("li")!;
  // 성분 총량 기준의 근거 링크도 그대로 남는다.
  expect(
    within(product).getAllByRole("link", { name: /MHLW/ }).length
  ).toBeGreaterThan(0);
});

test.each(["0", "-1", "abc", ""])(
  "답이 0보다 큰 수가 아니면(%j) 제출하지 않고 질문 종류와 무관한 문구로 안내한다",
  async (value) => {
    onApi("POST /api/assessments", () => jsonResponse(awaiting));
    const question = await lookupWithQuantity();

    answer(question, value);

    expect(within(question).getByRole("alert").textContent).toBe(
      "0보다 큰 수를 입력하세요."
    );
    expect(requestsTo("POST /api/assessments")).toHaveLength(1);
  }
);

// 첫 조회 뒤의 판정 응답은 테스트가 차례로 직접 돌려준다.
function holdLaterResponses() {
  const waiting: ((response: Response) => void)[] = [];
  onApi("POST /api/assessments", () =>
    requestsTo("POST /api/assessments").length === 1
      ? jsonResponse(awaiting)
      : new Promise<Response>((resolve) => waiting.push(resolve))
  );
  return waiting;
}

const answeredResult = followUpResult("ANSWERED", {
  status: "NO_RESTRICTION_FOUND",
  displayLabel: "제한 미발견",
  reason: "며칠분이 기준 이하입니다.",
});

async function answerThenGoBack() {
  const waiting = holdLaterResponses();
  answer(await lookupWithQuantity(), "2");
  await waitFor(() => expect(waiting).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "약 목록으로 돌아가기" }));
  return waiting;
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test.each([
  ["성공", () => jsonResponse(answeredResult)],
  ["실패", () => jsonResponse({ code: "INTERNAL_ERROR" }, 500)],
])(
  "답변 응답을 기다리는 동안 약 목록으로 돌아가면 늦게 온 응답(%s)으로 결과 화면을 다시 띄우지 않는다",
  async (_label, response) => {
    const [respondToAnswer] = await answerThenGoBack();

    respondToAnswer(response());
    await settle();

    expect(
      screen.queryByRole("group", { name: `${tylenol.productName} 추가 질문` })
    ).toBeNull();
    expect(screen.getByRole("button", { name: "조회" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  }
);

test("답변 응답을 기다리는 동안 약 목록으로 돌아가 다시 조회하면 늦게 온 답변 응답 대신 새 조회 결과를 보여 준다", async () => {
  const waiting = await answerThenGoBack();

  fireEvent.click(screen.getByRole("button", { name: "조회" }));
  await waitFor(() => expect(waiting).toHaveLength(2));
  const [respondToAnswer, respondToLookup] = waiting;
  respondToAnswer(jsonResponse(answeredResult));
  await settle();
  expect(
    screen.queryByRole("group", { name: `${tylenol.productName} 추가 질문` })
  ).toBeNull();

  respondToLookup(jsonResponse(awaiting));
  await waitFor(() => expect(stateOf(currentQuestion())).toBe("답변 대기"));
});

const dontKnowResult = followUpResult("DONT_KNOW", {
  status: "UNKNOWN",
  displayLabel: "판단 보류",
  reason: "본인 1일 복용량을 알 수 없어 며칠분 기준을 판단 보류합니다.",
});

// 답이 없으면 답변 대기, dontKnow 답이 있으면 모름으로 돌려주는 BE
function respondByAnswers() {
  onApi("POST /api/assessments", ({ body }) => {
    const answers = (body as { answers?: { dontKnow?: true }[] }).answers;
    return jsonResponse(answers?.[0]?.dontKnow ? dontKnowResult : awaiting);
  });
}

test("모름을 한 번 더 누르면 모름을 거두고 답 없이 다시 판정해 답변 대기로 돌아간다", async () => {
  respondByAnswers();
  const question = await lookupWithQuantity();

  fireEvent.click(dontKnowButton(question));
  await waitFor(() => expect(stateOf(currentQuestion())).toBe("모름"));

  fireEvent.click(dontKnowButton(currentQuestion()));

  await waitFor(() => expect(stateOf(currentQuestion())).toBe("답변 대기"));
  // 답하지 않은 질문은 모름과 달리 답을 보내지 않는다.
  expect(requestsTo("POST /api/assessments")[2].body).not.toHaveProperty(
    "answers"
  );
  expect(dontKnowButton(currentQuestion()).getAttribute("aria-pressed")).toBe(
    "false"
  );
});

async function dontKnowThenGoBack() {
  respondByAnswers();
  fireEvent.click(dontKnowButton(await lookupWithQuantity()));
  await waitFor(() => expect(stateOf(currentQuestion())).toBe("모름"));
  fireEvent.click(screen.getByRole("button", { name: "약 목록으로 돌아가기" }));
}

test("약 목록으로 돌아가 입력을 바꾸지 않고 다시 조회하면 보낸 답을 함께 보낸다", async () => {
  await dontKnowThenGoBack();

  fireEvent.click(screen.getByRole("button", { name: "조회" }));

  await waitFor(() => expect(stateOf(currentQuestion())).toBe("모름"));
  expect(answersOf(2)).toEqual([{ questionId, dontKnow: true }]);
});

test("목적지를 바꾸면 이전 목적지에서 보낸 답을 버리고 다시 조회한다", async () => {
  const thailand = { code: "TH", code3: "THA", name: "태국" };
  onApi("GET /api/countries", () =>
    jsonResponse({ origin: korea, destinations: [japan, thailand] })
  );
  await dontKnowThenGoBack();

  fireEvent.click(screen.getByRole("combobox", { name: "도착 국가" }));
  fireEvent.click(screen.getByRole("option", { name: /태국/ }));
  fireEvent.click(screen.getByRole("button", { name: "조회" }));

  await waitFor(() =>
    expect(requestsTo("POST /api/assessments")).toHaveLength(3)
  );
  const lookup = requestsTo("POST /api/assessments")[2].body;
  expect(lookup).toMatchObject({ destination: "TH" });
  expect(lookup).not.toHaveProperty("answers");
});

test("약을 빼면 그 약의 질문에 보낸 답을 버려, 다시 담아 조회해도 답변 대기로 묻는다", async () => {
  await dontKnowThenGoBack();

  fireEvent.click(
    screen.getByRole("button", { name: `${tylenol.productName} 제거` })
  );
  searchFor("타이레놀");
  fireEvent.click(
    await screen.findByRole("option", { name: `${tylenol.productName} 추가` })
  );
  fireEvent.click(screen.getByRole("button", { name: "조회" }));

  await waitFor(() => expect(stateOf(currentQuestion())).toBe("답변 대기"));
  expect(requestsTo("POST /api/assessments")[2].body).not.toHaveProperty(
    "answers"
  );
});

const pendingDaysSupply = {
  status: "UNKNOWN",
  displayLabel: "판단 보류",
  reason: "본인 1일 복용량에 답하면 며칠분을 확인할 수 있습니다.",
};

test("BE 질문 문구에 HTML이 있어도 실행하지 않고 글자 그대로 보여 준다", async () => {
  const htmlPrompt = '<img src="x" onerror="alert(1)">하루에 몇 tablet?';
  onApi("POST /api/assessments", () =>
    jsonResponse(
      followUpResult(
        "AWAITING_ANSWER",
        pendingDaysSupply,
        dailyDoseQuestion("AWAITING_ANSWER", { prompt: htmlPrompt })
      )
    )
  );

  const question = await lookupWithQuantity();

  expect(question.querySelector("img")).toBeNull();
  expect(within(question).getByText(htmlPrompt)).toBeTruthy();
  expect(
    within(question).getByRole("textbox", { name: htmlPrompt })
  ).toBeTruthy();
});

test.each([
  [
    "화면이 모르는 종류(text)",
    dailyDoseQuestion("AWAITING_ANSWER", {
      questionId: `traveler.example:${tylenol.medicationId}`,
      fieldId: "traveler.example",
      kind: "text",
      unit: undefined,
      constraints: {},
    }),
  ],
  [
    // Input Registry 이전(#280)에 저장된 조회 기록의 예전 질문 모양
    "조회 기록에 남은 예전 질문(kind TRAVELER_DAILY_DOSE, constraints 없음)",
    {
      questionId: `TRAVELER_DAILY_DOSE:${tylenol.medicationId}`,
      kind: "TRAVELER_DAILY_DOSE",
      medicationId: tylenol.medicationId,
      ruleIds: ["jp-rx-days-supply"],
      unit: "tablet",
      state: "AWAITING_ANSWER",
      prompt,
    },
  ],
])(
  "%s의 질문은 입력 없이 확인 필요 안내와 기준별 이유를 보여 준다",
  async (_label, question) => {
    onApi("POST /api/assessments", () =>
      jsonResponse(
        followUpResult("AWAITING_ANSWER", pendingDaysSupply, question)
      )
    );

    const group = await lookupWithQuantity();

    expect(
      within(group).getByText(
        "확인 필요: 이 질문은 아직 화면에서 답할 수 없어요."
      )
    ).toBeTruthy();
    expect(within(group).queryByRole("textbox")).toBeNull();
    expect(within(group).queryByRole("button")).toBeNull();
    expect(stateOf(group)).toBe("답변 대기");
    expect(group.textContent).toContain(pendingDaysSupply.reason);
  }
);

test("여행 전체 질문(date)은 품목 목록 위에서 답하고, 답을 약 목록·수량과 함께 보내 다시 판정한다", async () => {
  const entryDate = {
    questionId: "example.entryDate",
    fieldId: "example.entryDate",
    kind: "date",
    medicationId: null,
    ruleIds: ["jp-rx-days-supply"],
    constraints: {},
    prompt: "입국 예정일은 언제인가요?",
  };
  const resultWith = (state: QuestionState) => ({
    ...awaiting,
    questions: [dailyDoseQuestion("AWAITING_ANSWER"), { ...entryDate, state }],
  });
  onApi("POST /api/assessments", ({ body }) =>
    jsonResponse(
      resultWith(
        (body as { answers?: unknown[] }).answers
          ? "ANSWERED"
          : "AWAITING_ANSWER"
      )
    )
  );
  await lookupWithQuantity();

  const strip = screen.getByRole("region", { name: "여행 전체 추가 질문" });
  fireEvent.change(within(strip).getByLabelText(entryDate.prompt), {
    target: { value: "2027-01-15" },
  });
  fireEvent.click(within(strip).getByRole("button", { name: "답변" }));

  await waitFor(() =>
    expect(
      within(
        screen.getByRole("region", { name: "여행 전체 추가 질문" })
      ).getByRole("status").textContent
    ).toBe("2027-01-15")
  );
  expect(requestsTo("POST /api/assessments")[1].body).toEqual({
    destination: "JP",
    medications: [
      { medicationId: tylenol.medicationId, quantity: 60, unit: "tablet" },
    ],
    answers: [{ questionId: entryDate.questionId, value: "2027-01-15" }],
  });
  // 품목 질문은 그대로 품목 카드 안에서 답변 대기로 남는다.
  expect(stateOf(currentQuestion())).toBe("답변 대기");
});
