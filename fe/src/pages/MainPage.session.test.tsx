import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { jsonResponse, onApi, requestsTo } from "../test/apiMock";
import { assessmentResult } from "../test/assessmentFixtures";
import { renderApp, searchFor, tylenol } from "../test/render";

// 판정 세션(ADR-0010): 답변 재판정에 앞 응답의 sessionId를 싣고, 409를 받으면 새 판정 세션으로
// 같은 입력과 답을 다시 보낸다.

const oldVersion = "2026.12.04";
const newVersion = "2026.12.07";

type Question = { fieldId: string; prompt: string };

const dailyDose: Question = {
  fieldId: "medication.dailyDose",
  prompt: "하루에 몇 tablet을 복용하나요?",
};
const usageDays: Question = {
  fieldId: "medication.usageDays",
  prompt: "며칠 동안 복용하나요?",
};
const remaining: Question = {
  fieldId: "medication.remainingTablets",
  prompt: "남은 정 수는 몇 개인가요?",
};

const idOf = ({ fieldId }: Question) => `${fieldId}:${tylenol.medicationId}`;

function question(asked: Question) {
  return {
    questionId: idOf(asked),
    fieldId: asked.fieldId,
    kind: "quantity",
    medicationId: tylenol.medicationId,
    ruleIds: [],
    unit: "tablet",
    constraints: { unit: "tablet", exclusiveMinimum: 0 },
    state: "AWAITING_ANSWER",
    prompt: asked.prompt,
  };
}

function result(
  sessionId: string,
  policyVersion: string,
  questions: Question[]
) {
  return assessmentResult({
    sessionId,
    policyVersion,
    questions: questions.map(question),
  });
}

type Body = {
  sessionId?: string;
  answers?: { questionId: string }[];
};

function bodyOf(index: number) {
  return requestsTo("POST /api/assessments")[index].body as Body;
}

/** 판정 요청마다 차례로 돌려줄 응답. 함수면 테스트가 직접 응답할 때까지 기다린다. */
function respondInOrder(responses: (() => Response | Promise<Response>)[]) {
  onApi("POST /api/assessments", () => {
    const next = responses[requestsTo("POST /api/assessments").length - 1];
    if (!next) throw new Error("예상하지 못한 판정 요청입니다.");
    return next();
  });
}

function held() {
  let respond: (response: Response) => void = () => {};
  const response = new Promise<Response>((resolve) => {
    respond = resolve;
  });
  return { response: () => response, respond };
}

async function lookup() {
  onApi("GET /api/medications", () => jsonResponse({ medications: [tylenol] }));
  renderApp();
  await screen.findByRole("combobox", { name: "도착 국가" });
  searchFor("타이레놀");
  fireEvent.click(
    await screen.findByRole("option", { name: `${tylenol.productName} 추가` })
  );
  fireEvent.click(screen.getByRole("button", { name: "조회" }));
  await screen.findAllByRole("group", {
    name: `${tylenol.productName} 추가 질문`,
  });
}

function questionGroup(asked: Question) {
  const group = screen
    .getAllByRole("group", { name: `${tylenol.productName} 추가 질문` })
    .find((candidate) =>
      within(candidate).queryByRole("textbox", { name: asked.prompt })
    );
  if (!group) throw new Error(`질문이 없습니다: ${asked.prompt}`);
  return group;
}

function answer(asked: Question, value: string) {
  const group = questionGroup(asked);
  fireEvent.change(within(group).getByRole("textbox", { name: asked.prompt }), {
    target: { value },
  });
  fireEvent.click(within(group).getByRole("button", { name: "답변" }));
}

function dontKnow(asked: Question) {
  fireEvent.click(
    within(questionGroup(asked)).getByRole("button", { name: "모름" })
  );
}

function policyVersionChanged() {
  return jsonResponse(
    { code: "POLICY_VERSION_CHANGED", activePolicyVersion: newVersion },
    409
  );
}

function toast() {
  return screen
    .getAllByRole("status")
    .find((element) => element.textContent?.includes("다시 판정했어요"));
}

test("첫 조회는 sessionId 없이 보내고, 답변 재판정에는 앞 응답의 sessionId를 싣고 다음 답변에는 새 응답의 sessionId를 싣는다", async () => {
  respondInOrder([
    () => jsonResponse(result("session-1", oldVersion, [dailyDose])),
    () => jsonResponse(result("session-2", oldVersion, [dailyDose])),
    () => jsonResponse(result("session-2", oldVersion, [dailyDose])),
  ]);
  await lookup();

  answer(dailyDose, "2");
  await waitFor(() =>
    expect(requestsTo("POST /api/assessments")).toHaveLength(2)
  );
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "답변" })).not.toBeNull()
  );
  dontKnow(dailyDose);
  await waitFor(() =>
    expect(requestsTo("POST /api/assessments")).toHaveLength(3)
  );

  expect(bodyOf(0)).not.toHaveProperty("sessionId");
  expect(bodyOf(1).sessionId).toBe("session-1");
  expect(bodyOf(2).sessionId).toBe("session-2");
});

test("정책 버전이 바뀐 409를 받으면 결과 위에 안내를 띄우고 같은 입력과 답을 sessionId 없이 다시 보내, 새 정책 버전 결과와 토스트를 보여 준다", async () => {
  const rerun = held();
  respondInOrder([
    () => jsonResponse(result("session-1", oldVersion, [dailyDose])),
    policyVersionChanged,
    rerun.response,
  ]);
  await lookup();

  answer(dailyDose, "2");

  const warning = await screen.findByText(/판단 기준이 갱신됐어요/);
  expect(warning.getAttribute("role")).toBe("alert");
  expect(warning.textContent).toContain(newVersion);
  expect(warning.textContent).toContain(
    "입력한 답을 그대로 두고 다시 판정할게요"
  );
  // 화면을 막는 대화상자는 쓰지 않는다.
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() =>
    expect(requestsTo("POST /api/assessments")).toHaveLength(3)
  );
  const { sessionId, ...fresh } = bodyOf(2);
  expect(sessionId).toBeUndefined();
  const { sessionId: _previous, ...answered } = bodyOf(1);
  expect(fresh).toEqual(answered);

  rerun.respond(jsonResponse(result("session-2", newVersion, [dailyDose])));

  await waitFor(() =>
    expect(toast()?.textContent).toBe(
      `새 기준으로 다시 판정했어요 (${oldVersion} → ${newVersion})`
    )
  );
  expect(screen.queryByText(/판단 기준이 갱신됐어요/)).toBeNull();
  expect(screen.getByText(new RegExp(`정책 버전 ${newVersion}`))).toBeTruthy();
});

test("판정 세션이 만료된 409를 받아도 안내를 띄우고 sessionId 없이 다시 판정한다", async () => {
  const rerun = held();
  respondInOrder([
    () => jsonResponse(result("session-1", oldVersion, [dailyDose])),
    () => jsonResponse({ code: "JUDGEMENT_SESSION_EXPIRED" }, 409),
    rerun.response,
  ]);
  await lookup();

  answer(dailyDose, "2");

  const warning = await screen.findByRole("alert");
  expect(warning.textContent).toContain(
    "입력한 답을 그대로 두고 다시 판정할게요"
  );
  await waitFor(() =>
    expect(requestsTo("POST /api/assessments")).toHaveLength(3)
  );
  expect(bodyOf(2)).not.toHaveProperty("sessionId");

  rerun.respond(jsonResponse(result("session-2", oldVersion, [dailyDose])));

  await waitFor(() =>
    expect(toast()?.textContent).toBe(
      `같은 기준으로 다시 판정했어요 (정책 버전 ${oldVersion})`
    )
  );
  expect(screen.queryByRole("alert")).toBeNull();
});

test("다시 판정한 결과에서 새로 생긴 질문만 새 질문으로 강조하고, 더는 묻지 않는 질문의 답은 버리고 남은 답은 다시 묻지 않는다", async () => {
  respondInOrder([
    () => jsonResponse(result("session-1", oldVersion, [dailyDose, usageDays])),
    () => jsonResponse(result("session-1", oldVersion, [dailyDose, usageDays])),
    policyVersionChanged,
    () => jsonResponse(result("session-2", newVersion, [dailyDose, remaining])),
    () => jsonResponse(result("session-2", newVersion, [dailyDose, remaining])),
  ]);
  await lookup();

  dontKnow(usageDays);
  await waitFor(() =>
    expect(requestsTo("POST /api/assessments")).toHaveLength(2)
  );
  await waitFor(() =>
    expect(
      within(questionGroup(dailyDose)).getByRole("button", { name: "답변" })
    ).toHaveProperty("disabled", false)
  );
  answer(dailyDose, "2");

  await waitFor(() => expect(toast()).toBeTruthy());
  expect(within(questionGroup(remaining)).getByText("새 질문")).toBeTruthy();
  expect(questionGroup(remaining).className).toContain("ring-cyan");
  expect(within(questionGroup(dailyDose)).queryByText("새 질문")).toBeNull();
  expect(questionGroup(dailyDose).className).not.toContain("ring-cyan");
  // 다시 판정할 때는 그때까지 보낸 답을 모두 싣는다.
  expect(bodyOf(3).answers?.map(({ questionId }) => questionId)).toEqual([
    idOf(usageDays),
    idOf(dailyDose),
  ]);

  dontKnow(remaining);

  await waitFor(() =>
    expect(requestsTo("POST /api/assessments")).toHaveLength(5)
  );
  expect(bodyOf(4).sessionId).toBe("session-2");
  expect(bodyOf(4).answers).toEqual([
    {
      questionId: idOf(dailyDose),
      value: { amount: 2, unit: "tablet" },
    },
    { questionId: idOf(remaining), dontKnow: true },
  ]);
});

test("다시 판정한 요청도 409로 실패하면 더 되풀이하지 않고 이전 결과와 함께 안내한다", async () => {
  respondInOrder([
    () => jsonResponse(result("session-1", oldVersion, [dailyDose])),
    policyVersionChanged,
    policyVersionChanged,
  ]);
  await lookup();

  answer(dailyDose, "2");

  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe(
      "판정하지 못했어요. 잠시 후 다시 시도해 주세요."
    )
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(requestsTo("POST /api/assessments")).toHaveLength(3);
  expect(screen.getByText(new RegExp(`정책 버전 ${oldVersion}`))).toBeTruthy();
});

test("판정 세션 저장소를 쓸 수 없으면(503) 이전 결과를 두고 다시 시도하라고 안내하며, 다시 답하면 같은 판정 세션으로 보낸다", async () => {
  respondInOrder([
    () => jsonResponse(result("session-1", oldVersion, [dailyDose])),
    () => jsonResponse({ code: "JUDGEMENT_SESSION_UNAVAILABLE" }, 503),
    () => jsonResponse(result("session-1", oldVersion, [dailyDose])),
  ]);
  await lookup();

  answer(dailyDose, "2");

  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe(
      "지금은 판정을 이어 갈 수 없어요. 입력한 내용은 그대로 있으니 잠시 후 다시 시도해 주세요."
    )
  );
  expect(requestsTo("POST /api/assessments")).toHaveLength(2);

  answer(dailyDose, "2");

  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(bodyOf(2).sessionId).toBe("session-1");
});

test("첫 조회에서 판정 세션 저장소를 쓸 수 없으면(503) 입력 화면에 다시 시도하라고 안내한다", async () => {
  respondInOrder([
    () => jsonResponse({ code: "JUDGEMENT_SESSION_UNAVAILABLE" }, 503),
  ]);
  onApi("GET /api/medications", () => jsonResponse({ medications: [tylenol] }));
  renderApp();
  await screen.findByRole("combobox", { name: "도착 국가" });
  searchFor("타이레놀");
  fireEvent.click(
    await screen.findByRole("option", { name: `${tylenol.productName} 추가` })
  );
  fireEvent.click(screen.getByRole("button", { name: "조회" }));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "지금은 판정을 이어 갈 수 없어요. 입력한 내용은 그대로 있으니 잠시 후 다시 시도해 주세요."
  );
  expect(screen.getByRole("button", { name: "조회" })).toBeTruthy();
});
