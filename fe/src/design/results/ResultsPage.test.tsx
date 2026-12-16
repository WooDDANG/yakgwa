import { useEffect } from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { DemoProvider } from "../model/DemoProvider";
import { useDemo } from "../model/useDemo";
import type { DemoTrip } from "../model/types";
import { fakeMedications, installFakeApi } from "../test/fakeApi";
import { assessmentResult } from "../../test/assessmentFixtures";
import { jsonResponse, onApi, requestsTo } from "../../test/apiMock";
import ResultsPage from "./ResultsPage";
import EvidenceDisclosure from "./EvidenceDisclosure";

const trip: DemoTrip = {
  mode: "detailed",
  origin: "KR",
  destination: "JP",
  purpose: "관광",
  stayDays: 5,
  startDate: "2026-12-25",
  items: fakeMedications.map((medication, index) => ({
    medicationId: medication.medicationId,
    quantity: String([10, 24, 31, 7][index]),
    unit: "tablet",
  })),
};

function ResultExample() {
  const { setTrip, submitLookup, result, sessionChecked } = useDemo();
  useEffect(() => {
    setTrip(trip);
  }, [setTrip]);
  return result ? (
    <ResultsPage />
  ) : (
    <button disabled={!sessionChecked} onClick={() => void submitLookup()}>
      API 결과 열기
    </button>
  );
}

beforeEach(() => {
  installFakeApi();
});

async function openResults(fromHistory = false) {
  render(
    <MemoryRouter
      initialEntries={[{ pathname: "/results", state: { fromHistory } }]}
    >
      <DemoProvider>
        <Routes>
          <Route path="/results" element={<ResultExample />} />
          <Route path="/history" element={<h1>조회 기록</h1>} />
        </Routes>
      </DemoProvider>
    </MemoryRouter>
  );
  await waitFor(() =>
    expect(
      (
        screen.getByRole("button", {
          name: "API 결과 열기",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false)
  );
  fireEvent.click(screen.getByRole("button", { name: "API 결과 열기" }));
  await screen.findByRole("heading", { name: "약 봉투별 반입 조회 결과" });
}
function summary(index: number) {
  return within(
    screen.getByRole("region", {
      name: fakeMedications[index].productName + " 판정 요약",
    })
  );
}
function openAssessment(index: number) {
  fireEvent.click(
    summary(index).getByRole("button", {
      name: fakeMedications[index].productName + " 판정 결과 상세보기",
    })
  );
  return within(screen.getByRole("dialog", { name: "판정 상세 결과" }));
}

const evidence = {
  authority: "공식 보건당국",
  locator: "제1조",
  quote: "원문의 실제 인용문",
  url: "https://example.gov/medicine",
  checkedOn: "2026-12-14",
};
function responseWithRules() {
  return assessmentResult({
    sessionId: "assessment-session",
    medications: fakeMedications.map((medication, index) => ({
      medicationId: medication.medicationId,
      productName: medication.productName,
      medicationDataVersion: "2026.12.04",
      imageUrl: null,
      status: medication.outcome[0],
      displayLabel: medication.outcome[1],
      reason: medication.productName + " API 사유",
      nextAction: medication.productName + " API 다음 행동",
      requiredProcedures: [],
      rules:
        index === 2
          ? [
              {
                id: "prohibited-rule",
                type: "unconditional",
                parameters: {},
                targetType: "ALL",
                targetMedicationClass: null,
                targetIngredientIds: [],
                status: "PROHIBITED",
                displayLabel: "금지 성분 확인",
                reason: "API가 준 금지 사유",
                nextAction: null,
                evidence: [evidence],
              },
              {
                id: "review-rule",
                type: "quantity",
                parameters: {},
                targetType: "ALL",
                targetMedicationClass: null,
                targetIngredientIds: [],
                status: "UNKNOWN",
                displayLabel: "추가 수량 확인",
                reason: "API가 준 확인 사유",
                nextAction: null,
                evidence: [{ ...evidence, locator: "제2조" }],
              },
            ]
          : [],
    })),
  });
}

test("기록에서 연 결과에서 돌아가기 버튼을 누르면 조회 기록으로 이동한다", async () => {
  await openResults(true);
  fireEvent.click(
    screen.getByRole("button", { name: /조회 기록으로 돌아가기/ })
  );
  expect(
    await screen.findByRole("heading", { name: "조회 기록" })
  ).toBeTruthy();
});

test("모바일은 판정별로 넘기고 탭을 바꾸면 첫 약부터 보여 준다", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  try {
    await openResults();
    expect(
      screen.queryByRole("button", { name: /조회 기록으로 돌아가기/ })
    ).toBeNull();
    const review = await screen.findByRole("tab", { name: "확인필요(2)" });
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe(
      "반입금지(1)"
    );
    fireEvent.click(review);
    const list = screen.getByRole("region", { name: "약품별 조회 결과" });
    Object.defineProperty(list, "clientWidth", { value: 320 });
    expect(screen.getByText("1/2")).toBeTruthy();
    fireEvent.scroll(list, { target: { scrollLeft: 320 } });
    expect(screen.getByText("2/2")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "반입가능(1)" }));
    expect(screen.getByText("1/1")).toBeTruthy();
    fireEvent.click(review);
    expect(list.scrollLeft).toBe(0);
    expect(screen.getByText("1/2")).toBeTruthy();
  } finally {
    vi.unstubAllGlobals();
  }
});

test("API 결과 네 상태를 세 표시 그룹으로 집계하고 금지 약부터 표시한다", async () => {
  await openResults();
  const counts = within(
    screen.getByRole("list", { name: "판정 상태별 약품 수" })
  ).getAllByRole("listitem");
  expect(counts.map((item) => item.textContent)).toEqual([
    "반입 금지1종",
    "확인 필요2종",
    "반입 가능1종",
  ]);
  expect(screen.getAllByRole("article")[0].getAttribute("aria-label")).toBe(
    fakeMedications[2].productName + " 조회 결과"
  );
  expect(screen.getAllByRole("article")).toHaveLength(4);
  expect(requestsTo("POST /api/assessments")).toHaveLength(1);
  expect(screen.getByText(/정책 버전 2026.12.04/)).toBeTruthy();
  expect(screen.getByText(/본 결과는 참고용/)).toBeTruthy();
  expect(screen.getByText(/본인이 쓸 약/)).toBeTruthy();
  expect(screen.queryByText(/디자인 확인용/)).toBeNull();
});

test("약품 상세는 선택한 품목의 API 정보와 모든 주성분을 표시하고 닫힌 뒤 초점을 돌려준다", async () => {
  onApi("GET /api/medications/:medicationId", ({ params }) =>
    jsonResponse({
      ...fakeMedications.find(
        (entry) => entry.medicationId === params.medicationId
      ),
      manufacturer: "서버에서 받은 제조사",
      medicationClass: "PRESCRIPTION",
      strengths: Array.from({ length: 7 }, (_, index) => ({
        whoInn: "성분" + index,
        amount: String(index + 1),
        amountUnit: "mg",
        basisQuantity: "1",
        basisUnit: "tablet",
      })),
    })
  );
  await openResults();
  const button = summary(2).getByRole("button", {
    name: fakeMedications[2].productName + " 약품 정보 상세보기",
  });
  button.focus();
  fireEvent.click(button);
  const dialog = within(screen.getByRole("dialog", { name: "약품 상세 정보" }));
  expect(await dialog.findByText("서버에서 받은 제조사")).toBeTruthy();
  expect(dialog.getByText("전문의약품")).toBeTruthy();
  expect(
    within(dialog.getByRole("list", { name: "주성분명 및 함량" })).getAllByRole(
      "listitem"
    )
  ).toHaveLength(7);
  expect(
    requestsTo("GET /api/medications/:medicationId").at(-1)?.params.medicationId
  ).toBe(fakeMedications[2].medicationId);
  fireEvent.click(dialog.getByRole("button", { name: "닫기" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(button);
  const assessment = openAssessment(2);
  expect(assessment.getByText("31tablet")).toBeTruthy();
  expect(assessment.getByText("대한민국")).toBeTruthy();
  expect(assessment.getByText("일본")).toBeTruthy();
});

test("약품 상세 요청 실패는 재시도할 수 있고 없는 제조사나 분류를 만들지 않는다", async () => {
  let failed = true;
  onApi("GET /api/medications/:medicationId", () =>
    failed
      ? jsonResponse({ code: "INTERNAL" }, 500)
      : jsonResponse(fakeMedications[0])
  );
  await openResults();
  fireEvent.click(
    summary(0).getByRole("button", {
      name: fakeMedications[0].productName + " 약품 정보 상세보기",
    })
  );
  const dialog = within(screen.getByRole("dialog", { name: "약품 상세 정보" }));
  await dialog.findByRole("alert");
  const retry = dialog.getByRole("button", { name: "다시 시도" });
  expect(retry.parentElement).toBe(
    dialog.getByRole("button", { name: "닫기" }).parentElement
  );
  failed = false;
  fireEvent.click(retry);
  await waitFor(() => expect(dialog.queryByRole("alert")).toBeNull());
  expect(await dialog.findByText("ingredient-a 10mg/tablet")).toBeTruthy();
  expect(dialog.queryByRole("button", { name: "다시 시도" })).toBeNull();
  expect(dialog.queryByText("약과 예시 제약사")).toBeNull();
  expect(dialog.getAllByText("정보 미제공").length).toBeGreaterThanOrEqual(2);
});

test("실제 규칙별 근거를 기본 펼침으로 표시하고 독립적으로 접으며 공식 인용과 확인일을 보존한다", async () => {
  onApi("POST /api/assessments", () => jsonResponse(responseWithRules()));
  await openResults();
  const dialog = openAssessment(2);
  expect(dialog.getByText("API가 준 금지 사유")).toBeTruthy();
  expect(dialog.getByText("API가 준 확인 사유")).toBeTruthy();
  for (const title of ["금지 성분 확인", "추가 수량 확인"]) {
    expect(
      dialog
        .getByRole("button", { name: title + " 근거 접기" })
        .getAttribute("aria-expanded")
    ).toBe("true");
    expect(dialog.getByRole("region", { name: title + " 근거" })).toBeTruthy();
  }
  const region = within(
    dialog.getByRole("region", { name: "금지 성분 확인 근거" })
  );
  expect(region.getByText("원문의 실제 인용문")).toBeTruthy();
  expect(region.getByText(/확인일 2026-12-14/)).toBeTruthy();
  const link = region.getByRole("link", {
    name: "공식 보건당국 · 제1조 원문 링크 (새 탭)",
  });
  expect(link.getAttribute("href")).toBe(evidence.url);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toContain("noopener");
  fireEvent.click(
    dialog.getByRole("button", { name: "금지 성분 확인 근거 접기" })
  );
  expect(
    dialog.queryByRole("region", { name: "금지 성분 확인 근거" })
  ).toBeNull();
  expect(
    dialog.getByRole("region", { name: "추가 수량 확인 근거" })
  ).toBeTruthy();
});

test("추가 질문 답변은 같은 API 판정 세션으로 보내고 성공한 새 결과를 표시한다", async () => {
  const question = {
    questionId: "medication.dailyDose:" + fakeMedications[2].medicationId,
    fieldId: "medication.dailyDose",
    kind: "quantity",
    medicationId: fakeMedications[2].medicationId,
    ruleIds: ["review-rule"],
    state: "AWAITING_ANSWER",
    prompt: "하루에 몇 정을 복용하나요?",
    unit: "tablet",
    constraints: { unit: "tablet", exclusiveMinimum: 0 },
  };
  let answered = false;
  onApi("POST /api/assessments", ({ body }) => {
    const request = body as { sessionId?: string };
    answered = Boolean(request.sessionId);
    return jsonResponse({
      ...responseWithRules(),
      questions: answered ? [] : [question],
    });
  });
  await openResults();
  const dialog = openAssessment(2);
  const submit = dialog.getByRole("button", { name: "답하고 다시 판정하기" });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(dialog.getByRole("textbox", { name: "1일 복용량" }), {
    target: { value: "2.5" },
  });
  fireEvent.click(submit);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(answered).toBe(true);
  expect(requestsTo("POST /api/assessments").at(-1)?.body).toMatchObject({
    sessionId: "assessment-session",
    answers: expect.arrayContaining([
      { questionId: question.questionId, value: { amount: 2.5 } },
    ]),
  });
  expect(
    openAssessment(2).queryByRole("textbox", { name: "1일 복용량" })
  ).toBeNull();
});

test("공식 근거가 없거나 안전한 원문 주소가 없으면 링크를 만들지 않는다", () => {
  const view = render(
    <EvidenceDisclosure
      tone="review"
      reason={{
        id: "none",
        title: "정보 확인",
        description: "확인 필요",
        evidence: [],
      }}
    />
  );
  expect(screen.getByText("연결된 공식 근거가 없어요.")).toBeTruthy();
  view.rerender(
    <EvidenceDisclosure
      tone="review"
      reason={{
        id: "unsafe",
        title: "정보 확인",
        description: "확인 필요",
        evidence: [{ title: "출처", url: "javascript:alert(1)" }],
      }}
    />
  );
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText("원문 주소 미제공")).toBeTruthy();
});
test("파일 저장 목록은 마우스와 터치로 열리고 Esc 또는 바깥 터치로 닫힌다", async () => {
  await openResults();
  const trigger = screen.getByRole("button", { name: "파일로 저장하기" });
  fireEvent.pointerOver(trigger, { pointerType: "mouse" });
  expect(screen.getByRole("button", { name: "PDF로 저장" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "EXCEL로 저장" })).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("list", { name: "파일 형식" })).toBeNull();
  fireEvent.click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  fireEvent.pointerDown(document.body);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
});
