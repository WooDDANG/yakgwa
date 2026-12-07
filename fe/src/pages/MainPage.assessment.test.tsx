import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { japan, jsonResponse, korea, onApi, requestsTo } from "../test/apiMock";
import { assessmentResult, ezn6, tylenolEr } from "../test/assessmentFixtures";
import { renderApp, searchFor, tylenol } from "../test/render";

async function addMedications(...names: string[]) {
  onApi("GET /api/medications", () =>
    jsonResponse({ medications: [tylenol, ezn6] })
  );
  renderApp();
  await screen.findByRole("combobox", { name: "도착 국가" });
  for (const name of names) {
    searchFor("정");
    fireEvent.click(
      await screen.findByRole("option", { name: `${name} 추가` })
    );
  }
}

function lookup() {
  fireEvent.click(screen.getByRole("button", { name: "조회" }));
}

test("조회하면 담은 약 전체를 판정하고 약별 판정·이유·다음 행동·근거와 정책 정보를 보여 준다", async () => {
  onApi("POST /api/assessments", () => jsonResponse(assessmentResult()));
  await addMedications("타이레놀정500밀리그램", "이지엔6이브연질캡슐");

  lookup();

  const report = await screen.findByRole("region", {
    name: "일본 입국 판정 결과",
  });
  const [request] = requestsTo("POST /api/assessments");
  expect(request.body).toEqual({
    destination: "JP",
    medications: [
      { medicationId: tylenol.medicationId },
      { medicationId: ezn6.medicationId },
    ],
  });

  const tylenolResult = within(report)
    .getByRole("heading", { name: "타이레놀정500밀리그램" })
    .closest("li")!;
  expect(within(tylenolResult).getByText("사전 승인·서류 필요")).toBeTruthy();
  expect(tylenolResult.textContent).toContain(
    "2개월분을 넘으면 사전 확인 서류가 필요합니다."
  );
  expect(tylenolResult.textContent).toContain("출국 전에 수량을 확인하세요.");
  expect(
    within(tylenolResult)
      .getByRole("link", { name: /MHLW/ })
      .getAttribute("href")
  ).toBe("https://www.mhlw.go.jp/medicines");

  // 판단 보류는 오류가 아니라 정상 결과로 보여 준다.
  const eznResult = within(report)
    .getByRole("heading", { name: "이지엔6이브연질캡슐" })
    .closest("li")!;
  expect(within(eznResult).getByText("판단 보류")).toBeTruthy();
  expect(eznResult.textContent).toContain(
    "수량을 입력하지 않아 기준을 확정할 수 없습니다."
  );

  const counts = within(report).getByRole("list", { name: "판정 상태별 개수" });
  expect(counts.textContent).toContain("사전 승인·서류 필요 1");
  expect(counts.textContent).toContain("판단 보류 1");
  expect(counts.textContent).not.toContain("반입 금지");

  expect(report.textContent).toContain("검토일 2026-12-04");
  expect(report.textContent).toContain("정책 버전 2026.12.04");
  expect(
    within(within(report).getByRole("region", { name: "참고 자료" })).getByRole(
      "link",
      { name: /MHLW/ }
    )
  ).toBeTruthy();
  expect(
    within(report).getByText(
      "본 결과는 참고용이며 공식 통관 허가를 보장하지 않습니다."
    )
  ).toBeTruthy();
});

test("결과 제목 아래 배너에 적용 범위와 영역별 판정 한계를 보여 준다", async () => {
  onApi("POST /api/assessments", () => jsonResponse(assessmentResult()));
  await addMedications("타이레놀정500밀리그램");

  lookup();

  const report = await screen.findByRole("region", {
    name: "일본 입국 판정 결과",
  });
  const banner = within(report).getByRole("region", {
    name: "적용 범위와 판정 한계",
  });
  // 배너는 결과 제목 바로 아래, 품목 판정보다 먼저 읽힌다.
  expect(
    banner.compareDocumentPosition(
      within(report).getByRole("list", { name: "판정 상태별 개수" })
    ) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(banner.textContent).toContain(
    "이 판정이 다루는 범위: 본인이 쓸 약 · 본인이 직접 휴대 · 일본 입국 시점"
  );
  expect(banner.textContent).toContain(
    "국제우편 발송, 다른 사람의 약 대리 운반, 판매·양도, 주사제에는 이 판정을 적용할 수 없습니다."
  );

  // 칩은 색만이 아니라 영역과 상태를 글자로 보여 준다.
  const chips = within(banner).getByRole("list", { name: "영역별 판정 한계" });
  expect(
    within(chips)
      .getAllByRole("listitem")
      .map(({ textContent }) => textContent?.replace(/[▴▾]/g, ""))
  ).toEqual(["세관: 검토함", "의약품: 일부 검토", "통제 성분: 검토 안 함"]);

  // 판정 한계가 있는 칩을 누르면 BE가 준 판정 한계 문구를 펼치고, 다시 누르면 접는다.
  const partial = within(chips).getByRole("button", {
    name: /의약품: 일부 검토/,
  });
  expect(partial.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(partial);
  expect(partial.getAttribute("aria-expanded")).toBe("true");
  const limitation = document.getElementById(
    partial.getAttribute("aria-controls")!
  )!;
  expect(limitation.textContent).toBe(
    "의약품 규정은 일부만 검토했습니다. 이 영역에서 제한을 찾지 못했어도 반입이 허용된다는 뜻은 아닙니다."
  );
  fireEvent.click(
    within(chips).getByRole("button", { name: /통제 성분: 검토 안 함/ })
  );
  expect(partial.getAttribute("aria-expanded")).toBe("false");
  expect(limitation.textContent).toBe(
    "통제 성분 규정은 검토하지 않았습니다. 이 영역의 제한은 판정에 반영되지 않았습니다."
  );

  // 검토를 마친 영역은 판정 한계가 없어 펼칠 문구가 없다.
  expect(within(chips).queryByRole("button", { name: /세관/ })).toBeNull();
});

test("결과 화면에서 돌아가면 담은 약과 목적지가 그대로 남아 있다", async () => {
  onApi("POST /api/assessments", () => jsonResponse(assessmentResult()));
  await addMedications("타이레놀정500밀리그램");

  lookup();
  fireEvent.click(
    await screen.findByRole("button", { name: "약 목록으로 돌아가기" })
  );

  const list = screen.getByRole("region", { name: /추가한 약 목록/ });
  expect(
    within(list).getByRole("heading", { name: "타이레놀정500밀리그램" })
  ).toBeTruthy();
  expect(
    screen.getByRole("combobox", { name: "도착 국가" }).textContent
  ).toContain("일본");
});

test.each([
  {
    situation: "지원하지 않는 품목이면(400)",
    respond: () => jsonResponse({ code: "UNSUPPORTED_MEDICATION" }, 400),
    message:
      "판정을 지원하지 않는 의약품이 포함되어 있어요. 목록에서 빼고 다시 조회해 주세요.",
  },
  {
    situation: "요청 형식이 올바르지 않으면(400)",
    respond: () => jsonResponse({ code: "INVALID_ASSESSMENT_REQUEST" }, 400),
    message:
      "조회 조건이 올바르지 않아요. 약 목록을 확인하고 다시 조회해 주세요.",
  },
  {
    situation: "요청이 너무 크면(413)",
    respond: () => new Response("Payload Too Large", { status: 413 }),
    message: "한 번에 조회할 약이 너무 많아요. 약 개수를 줄여 주세요.",
  },
  {
    situation: "정책 버전을 사용할 수 없으면(503)",
    respond: () => jsonResponse({ code: "POLICY_RELEASE_UNAVAILABLE" }, 503),
    message:
      "지금은 의약품 정보를 확인할 수 없어요. 잠시 후 다시 시도해 주세요.",
  },
])("$situation 결과 대신 그 상황을 안내한다", async ({ respond, message }) => {
  onApi("POST /api/assessments", respond);
  await addMedications("타이레놀정500밀리그램");

  lookup();

  expect(await screen.findByText(message)).toBeTruthy();
  expect(screen.queryByRole("region", { name: /판정 결과/ })).toBeNull();
});

test("판정을 기다리는 동안에는 조회를 다시 보낼 수 없다", async () => {
  onApi("POST /api/assessments", () => new Promise(() => {}));
  await addMedications("타이레놀정500밀리그램");

  lookup();
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "조회 중" }) as HTMLButtonElement)
        .disabled
    ).toBe(true)
  );
  fireEvent.click(screen.getByRole("button", { name: "조회 중" }));

  expect(requestsTo("POST /api/assessments")).toHaveLength(1);
});

test("약을 담지 않으면 판정을 요청하지 않고 안내한다", async () => {
  renderApp();
  await screen.findByRole("combobox", { name: "도착 국가" });

  lookup();

  expect(
    screen.getByText("조회할 약을 한 개 이상 추가해 주세요.")
  ).toBeTruthy();
  expect(requestsTo("POST /api/assessments")).toHaveLength(0);
});

const unsupportedMessage =
  "판정을 지원하지 않는 의약품이 포함되어 있어요. 목록에서 빼고 다시 조회해 주세요.";

async function failAssessment() {
  onApi("POST /api/assessments", () =>
    jsonResponse({ code: "UNSUPPORTED_MEDICATION" }, 400)
  );
  await addMedications("타이레놀정500밀리그램", "이지엔6이브연질캡슐");
  lookup();
  expect((await screen.findByRole("alert")).textContent).toBe(
    unsupportedMessage
  );
}

test("판정이 실패한 뒤 약을 제거하면 이전 판정 오류 문구가 사라진다", async () => {
  await failAssessment();

  fireEvent.click(
    screen.getByRole("button", { name: "이지엔6이브연질캡슐 제거" })
  );

  expect(screen.queryByRole("alert")).toBeNull();
});

test("판정이 실패한 뒤 약을 추가하면 이전 판정 오류 문구가 사라진다", async () => {
  await failAssessment();
  onApi("GET /api/medications", () =>
    jsonResponse({ medications: [tylenolEr] })
  );

  searchFor("정");
  fireEvent.click(
    await screen.findByRole("option", { name: `${tylenolEr.productName} 추가` })
  );

  expect(screen.queryByRole("alert")).toBeNull();
});

test("판정이 실패한 뒤 수량을 바꾸면 이전 판정 오류 문구가 사라진다", async () => {
  await failAssessment();

  fireEvent.change(
    screen.getByRole("spinbutton", { name: "타이레놀정500밀리그램 수량" }),
    { target: { value: "10" } }
  );

  expect(screen.queryByRole("alert")).toBeNull();
});

test("판정이 실패한 뒤 도착 국가를 바꾸면 이전 판정 오류 문구가 사라진다", async () => {
  onApi("GET /api/countries", () =>
    jsonResponse({
      origin: korea,
      destinations: [japan, { code: "TH", code3: "THA", name: "태국" }],
    })
  );
  await failAssessment();

  fireEvent.click(screen.getByRole("combobox", { name: "도착 국가" }));
  fireEvent.click(screen.getByRole("option", { name: /태국/ }));

  expect(screen.queryByRole("alert")).toBeNull();
});

test("판정이 실패한 뒤 초기화하면 이전 판정 오류 문구도 사라진다", async () => {
  await failAssessment();

  fireEvent.click(screen.getByRole("button", { name: "초기화" }));

  expect(screen.queryByRole("alert")).toBeNull();
});

test("판정을 기다리는 동안 입력을 바꿔도 조회 중 상태를 유지하고 결과를 보여 준다", async () => {
  let respond: (response: Response) => void = () => {};
  onApi(
    "POST /api/assessments",
    () => new Promise<Response>((resolve) => (respond = resolve))
  );
  await addMedications("타이레놀정500밀리그램", "이지엔6이브연질캡슐");
  lookup();
  await screen.findByRole("button", { name: "조회 중" });

  fireEvent.click(
    screen.getByRole("button", { name: "이지엔6이브연질캡슐 제거" })
  );

  expect(
    (screen.getByRole("button", { name: "조회 중" }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
  respond(jsonResponse(assessmentResult()));
  expect(
    await screen.findByRole("region", { name: "일본 입국 판정 결과" })
  ).toBeTruthy();
});
