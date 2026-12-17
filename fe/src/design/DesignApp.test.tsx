import { StrictMode } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import DesignApp from "./DesignApp";
import { jsonResponse, onApi, requestsTo } from "../test/apiMock";
import { installFakeApi } from "./test/fakeApi";

let api: ReturnType<typeof installFakeApi>;
beforeEach(() => {
  api = installFakeApi();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
});

function LocationProbe() {
  const { pathname } = useLocation();
  return (
    <span hidden data-testid="current-pathname">
      {pathname}
    </span>
  );
}
// 비동기 응답(국가·검색·판정)이 화면에 반영되도록 기다린다. 가짜 타이머에서는 시간을 흘린다.
async function settle() {
  await act(async () => {
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(300);
    else await new Promise((resolve) => setTimeout(resolve, 300));
  });
}
async function openApp(path = "/") {
  const view = render(
    <StrictMode>
      <MemoryRouter initialEntries={[path]}>
        <DesignApp />
        <LocationProbe />
      </MemoryRouter>
    </StrictMode>
  );
  await settle();
  return view;
}
// 비회원 시작·로그인·보호된 경로에서는 조회 기록과 판정 API를 부르지 않는다.
function expectNoSavedLookups() {
  expect(requestsTo("GET /api/assessments/history")).toHaveLength(0);
  expect(requestsTo("POST /api/assessments")).toHaveLength(0);
}
function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
}
function selectCountry(label: string, optionName: string) {
  fireEvent.click(screen.getByRole("combobox", { name: label }));
  fireEvent.click(
    within(screen.getByRole("listbox", { name: label })).getByRole("option", {
      name: optionName,
    })
  );
}
async function login(password = "demo-pass-1") {
  click(/로그인하고 기록 저장하기/);
  fireEvent.change(screen.getByLabelText("이메일 주소"), {
    target: { value: "traveler@yakgwa.kr" },
  });
  fireEvent.change(screen.getByLabelText("비밀번호"), {
    target: { value: password },
  });
  click("로그인");
  await settle();
}
async function prepareTicket() {
  selectCountry("도착 국가", "일본 (JPN)");
  click(/STEP 2.*소지 예정 약 목록/);
}
async function addMedication(letter: string) {
  const search = screen.getByRole("combobox", {
    name: "약 이름 또는 성분 검색",
  });
  fireEvent.focus(search);
  fireEvent.change(search, { target: { value: "예시 의약품 " + letter } });
  await settle();
  click(new RegExp("예시 의약품 " + letter + ".*담기"));
}

test("시작·로그인 메뉴를 숨기고 비회원에게 조회·내 정보만 표시한다", async () => {
  await openApp();
  expect(screen.queryByRole("button", { name: "다크 모드" })).toBeNull();
  expect(screen.queryByRole("navigation")).toBeNull();
  click(/로그인하고 기록 저장하기/);
  expect(screen.queryByRole("navigation")).toBeNull();
  click("비밀번호 찾기");
  expect(
    within(screen.getByRole("dialog")).getByRole("status").textContent
  ).toContain("비밀번호");
  click("닫기");
  click("비회원으로 바로 시작하기");
  expect(screen.getByRole("button", { name: "다크 모드" })).toBeTruthy();
  const nav = screen.getByRole("navigation");
  expect(
    within(nav)
      .getAllByRole("link")
      .map((link) => link.textContent)
  ).toEqual(["조회", "내 정보"]);
  expect(within(nav).queryByRole("button")).toBeNull();
  expectNoSavedLookups();
});

test("로그인은 회원 메뉴를 표시하며 로그아웃하면 시작 화면으로 돌아간다", async () => {
  await openApp();
  await login();
  const nav = screen.getByRole("navigation");
  expect(
    within(nav)
      .getAllByRole("link")
      .map((link) => link.textContent)
  ).toEqual(["조회", "기록", "내 정보"]);
  fireEvent.click(within(nav).getByRole("link", { name: "내 정보" }));
  click("로그아웃");
  await settle();
  expect(screen.getByRole("heading", { name: "약과", level: 1 })).toBeTruthy();
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain(
    "yakgwa-demo"
  );
  expect(requestsTo("POST /api/assessments")).toHaveLength(0);
});

test("조회 입력 흐름을 거치며 약을 담거나 빼면 즉시 조회 가능 상태가 바뀐다", async () => {
  await openApp();
  click("비회원으로 바로 시작하기");
  expect(screen.getByText(/STEP 0 \/ 3/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "간략 검색" })).toBeNull();
  expect(screen.queryByRole("button", { name: "상세 검색" })).toBeNull();
  await prepareTicket();
  expect(screen.getByText(/STEP 1 \/ 3/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /약 목록 확인/ })).toBeNull();
  expect(
    screen
      .getByRole("button", { name: /^(티켓 뜯고 )?조회하기$/ })
      .hasAttribute("disabled")
  ).toBe(true);
  await addMedication("A");
  expect(screen.getByText(/STEP 2 \/ 3/)).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: /^(티켓 뜯고 )?조회하기$/ })
      .hasAttribute("disabled")
  ).toBe(false);
  expect(screen.queryByRole("spinbutton", { name: /소지 수량/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "제품 정보" })).toBeNull();
  click("예시 의약품 A 500mg 삭제");
  expect(
    screen
      .getByRole("button", { name: /^(티켓 뜯고 )?조회하기$/ })
      .hasAttribute("disabled")
  ).toBe(true);
  expectNoSavedLookups();
});
test("StrictMode에서도 같은 티켓에서 5초 동안 조회하고 결과와 기록 한 건만 만든다", async () => {
  vi.useFakeTimers();
  await openApp();
  await login();
  await prepareTicket();
  for (const letter of ["A", "B", "C", "D"]) await addMedication(letter);
  const ticketHeading = screen.getByRole("heading", {
    name: "의약품 반입 조회",
  });
  const medicationHeading = screen.getByRole("heading", {
    name: "예시 의약품 A 500mg",
  });
  click("티켓 뜯고 조회하기");
  click("확인");
  expect(screen.getByTestId("current-pathname").textContent).toBe("/lookup");
  expect(document.body.contains(ticketHeading)).toBe(true);
  expect(document.body.contains(medicationHeading)).toBe(true);
  expect(
    screen
      .getByRole("progressbar", { name: "조회 진행률" })
      .getAttribute("aria-valuenow")
  ).toBe("0");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(999);
  });
  expect(screen.getByTestId("current-pathname").textContent).toBe("/lookup");
  expect(document.body.contains(ticketHeading)).toBe(true);
  expect(document.body.contains(medicationHeading)).toBe(true);
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "0"
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "20"
  );
  for (const progress of ["40", "60", "80"]) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByTestId("current-pathname").textContent).toBe("/lookup");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      progress
    );
  }
  await act(async () => {
    await vi.advanceTimersByTimeAsync(999);
  });
  expect(screen.getByTestId("current-pathname").textContent).toBe("/lookup");
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "80"
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(screen.getByTestId("current-pathname").textContent).toMatch(
    /^\/results\/[\da-f-]+$/
  );
  expect(
    screen.getByRole("heading", { name: "약 봉투별 반입 조회 결과" })
  ).toBeTruthy();
  for (const label of ["반입 가능", "확인 필요", "반입 금지"]) {
    expect(screen.getAllByText(label).length).toBeGreaterThan(0);
  }
  expect(
    screen.getAllByRole("button", { name: /약 봉투 판정 결과 열기/ })
  ).toHaveLength(4);
  expect(
    screen.getByText(/법적·의학적 자문이나 공식 통관 허가를 제공하지 않습니다/)
  ).toBeTruthy();
  expect(screen.getByText(/정책 버전 2026.12.04/)).toBeTruthy();
  const card = screen.getByRole("button", {
    name: "예시 의약품 B 200mg 약 봉투 판정 결과 열기",
  });
  card.focus();
  fireEvent.click(card);
  const details = screen.getByRole("dialog", { name: "판정 상세 결과" });
  expect(
    within(details).getByText(
      /법적·의학적 자문이나 공식 통관 허가를 제공하지 않습니다/
    )
  ).toBeTruthy();
  expect(
    within(details).getByText(/공식 통관 허가를 제공하지 않습니다/)
  ).toBeTruthy();
  const source = within(details).getByRole("link", {
    name: /예시 기관.*원문 링크/,
  });
  expect(source.getAttribute("href")).toBe("https://example.gov/rule");
  expect(source.getAttribute("target")).toBe("_blank");
  expect(source.getAttribute("rel")).toContain("noopener");
  expect(within(details).getByText(/예시 기관 · 제1조/)).toBeTruthy();
  click("닫기");
  expect(document.activeElement).toBe(card);
  // 근거가 연결되지 않은 품목은 링크 대신 안내를 보여 준다.
  fireEvent.click(
    screen.getByRole("button", {
      name: "예시 의약품 A 500mg 약 봉투 판정 결과 열기",
    })
  );
  const noEvidence = screen.getByRole("dialog", { name: "판정 상세 결과" });
  expect(
    within(noEvidence).getByText(/연결된 공식 근거가 없어요/)
  ).toBeTruthy();
  expect(
    within(
      within(noEvidence).getByRole("region", { name: "판정 사유" })
    ).queryByRole("link", { name: /원문 링크/ })
  ).toBeNull();
  click("닫기");
  // 판정은 StrictMode에서도 한 번만 보냈고, 저장된 기록이 한 건 늘었다.
  expect(requestsTo("POST /api/assessments")).toHaveLength(1);
  fireEvent.click(screen.getByRole("link", { name: "기록" }));
  await settle();
  expect(
    screen.getAllByRole("button", { name: /조회 기록 결과 다시 보기/ })
  ).toHaveLength(7);
});

test("조회 진행 중 다른 화면으로 이동하면 결과로 넘어가지 않고 이미 저장된 기록만 늘어난다", async () => {
  vi.useFakeTimers();
  await openApp();
  await login();
  await prepareTicket();
  await addMedication("A");
  click("티켓 뜯고 조회하기");
  click("확인");
  fireEvent.click(screen.getByRole("link", { name: "기록" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(6000);
  });
  expect(screen.getByTestId("current-pathname").textContent).toBe("/history");
  expect(screen.getByRole("heading", { name: "이전 검색 기록" })).toBeTruthy();
  expect(requestsTo("POST /api/assessments")).toHaveLength(1);
  expect(
    screen.getAllByRole("button", { name: /조회 기록 결과 다시 보기/ })
  ).toHaveLength(7);
});

test("모션 감소 설정에서도 5초 동안 조회한 뒤 결과와 기록 한 건만 만든다", async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  );
  await openApp();
  await login();
  await prepareTicket();
  await addMedication("A");
  click("티켓 뜯고 조회하기");
  click("확인");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4999);
  });
  expect(screen.getByTestId("current-pathname").textContent).toBe("/lookup");
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "80"
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(screen.getByTestId("current-pathname").textContent).toMatch(
    /^\/results\/[\da-f-]+$/
  );
  expect(
    screen.getByRole("heading", { name: "약 봉투별 반입 조회 결과" })
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: "기록" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(6000);
  });
  expect(screen.getByTestId("current-pathname").textContent).toBe("/history");
  expect(requestsTo("POST /api/assessments")).toHaveLength(1);
  expect(
    screen.getAllByRole("button", { name: /조회 기록 결과 다시 보기/ })
  ).toHaveLength(7);
});

test("기록 전체 초기화는 확인 후 반영되고 빈 목록을 안내한다", async () => {
  await openApp();
  await login();
  await settle();
  fireEvent.click(screen.getByRole("link", { name: "내 정보" }));
  click("초기화");
  click("취소");
  expect(screen.getByText(/조회 내역 6건 삭제/)).toBeTruthy();
  click("초기화");
  click("모두 초기화");
  await settle();
  expect(requestsTo("DELETE /api/assessments/history/:historyId")).toHaveLength(
    6
  );
  fireEvent.click(screen.getByRole("link", { name: "기록" }));
  await settle();
  expect(
    screen.getByRole("heading", { name: "아직 보관된 티켓이 없어요" })
  ).toBeTruthy();
});

test.each(["/history", "/profile", "/results"])(
  "직접 진입 %s는 필요한 상태 없이는 보호한다",
  async (path) => {
    await openApp(path);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByRole("region", { name: "조회 기록 목록" })).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "약 봉투별 반입 조회 결과" })
    ).toBeNull();
    if (path === "/history") {
      expect(
        screen.getByRole("heading", { name: "로그인이 필요한 서비스입니다." })
      ).toBeTruthy();
    }
    expectNoSavedLookups();
  }
);

test("제거된 로딩 경로는 시작 화면으로 돌아간다", async () => {
  await openApp("/loading");
  expect(screen.getByTestId("current-pathname").textContent).toBe("/");
  expect(screen.getByRole("heading", { name: "약과", level: 1 })).toBeTruthy();
  expect(screen.queryByRole("progressbar")).toBeNull();
  expectNoSavedLookups();
});

test("앞 단계를 수정해 국가 선택을 지우면 조회를 막고 담은 약은 유지한다", async () => {
  await openApp();
  click("비회원으로 바로 시작하기");
  await prepareTicket();
  await addMedication("A");
  click(/STEP 1.*출발지 및 도착지/);
  selectCountry("도착 국가", "도착 국가 선택");
  const submit = screen.getByRole("button", { name: "티켓 뜯고 조회하기" });
  expect(submit.hasAttribute("disabled")).toBe(true);
  click(/STEP 2.*소지 예정 약 목록/);
  expect(
    screen.getByRole("heading", { name: "예시 의약품 A 500mg" })
  ).toBeTruthy();
  expect(submit.hasAttribute("disabled")).toBe(true);
  expect(screen.queryByRole("alert")).toBeNull();
  click(/STEP 1.*출발지 및 도착지/);
  selectCountry("도착 국가", "일본 (JPN)");
  expect(submit.hasAttribute("disabled")).toBe(false);
  selectCountry("출발 국가", "출발 국가 선택");
  expect(submit.hasAttribute("disabled")).toBe(true);
  selectCountry("출발 국가", "대한민국 (KOR)");
  expect(submit.hasAttribute("disabled")).toBe(false);
});

test("동작 알림은 하단에 표시하고 새 알림이 이전 만료 시점에 사라지지 않는다", async () => {
  vi.useFakeTimers();
  await openApp("/lookup");
  click(/STEP 2.*소지 예정 약 목록/);
  await addMedication("A");
  expect(screen.getByRole("status").textContent).toContain("예시 의약품 A");
  expect(
    screen
      .getByRole("region", { name: "의약품 반입 조회" })
      .contains(screen.getByRole("status"))
  ).toBe(false);
  act(() => {
    vi.advanceTimersByTime(2000);
  });
  await addMedication("B");
  expect(screen.getByRole("status").textContent).toContain("예시 의약품 B");
  act(() => {
    vi.advanceTimersByTime(1900);
  });
  expect(screen.getByRole("status").textContent).toContain("예시 의약품 B");
  act(() => {
    vi.advanceTimersByTime(2000);
  });
  expect(screen.queryByRole("status")).toBeNull();
});

test("약을 먼저 입력해도 출발·도착 국가가 모두 있어야 조회할 수 있다", async () => {
  await openApp("/lookup");
  click(/STEP 2.*소지 예정 약 목록/);
  await addMedication("A");
  const submit = screen.getByRole("button", { name: "티켓 뜯고 조회하기" });
  expect(submit.hasAttribute("disabled")).toBe(true);
  click(/STEP 1.*출발지 및 도착지/);
  selectCountry("출발 국가", "출발 국가 선택");
  selectCountry("도착 국가", "일본 (JPN)");
  expect(submit.hasAttribute("disabled")).toBe(true);
  selectCountry("출발 국가", "대한민국 (KOR)");
  expect(submit.hasAttribute("disabled")).toBe(false);
  expect(screen.queryByRole("alert")).toBeNull();
  expectNoSavedLookups();
});

test("출발 국가가 BE가 정한 한 곳뿐이고 도착 목록에는 지원 국가만 나온다", async () => {
  await openApp("/lookup");
  const optionsOf = (label: string) =>
    within(screen.getByRole("listbox", { name: label }))
      .getAllByRole("option")
      .map((option) => option.getAttribute("aria-label"));
  fireEvent.click(screen.getByRole("combobox", { name: "출발 국가" }));
  expect(optionsOf("출발 국가")).toEqual(["출발 국가 선택", "대한민국 (KOR)"]);
  fireEvent.keyDown(screen.getByRole("combobox", { name: "출발 국가" }), {
    key: "Escape",
  });
  fireEvent.click(screen.getByRole("combobox", { name: "도착 국가" }));
  expect(optionsOf("도착 국가")).toEqual([
    "도착 국가 선택",
    "일본 (JPN)",
    "미국 (USA)",
    "태국 (THA)",
    "베트남 (VNM)",
    "영국 (GBR)",
  ]);
});

test("출발을 해제하면 도착값을 유지한 채 조회를 막고 다시 고르면 조회할 수 있다", async () => {
  await openApp("/lookup");
  await prepareTicket();
  await addMedication("A");
  const submit = screen.getByRole("button", { name: "티켓 뜯고 조회하기" });
  expect(submit.hasAttribute("disabled")).toBe(false);
  click(/STEP 1.*출발지 및 도착지/);

  selectCountry("출발 국가", "출발 국가 선택");
  const destination = screen.getByRole("combobox", { name: "도착 국가" });
  expect(destination.textContent).toContain("일본");
  expect(submit.hasAttribute("disabled")).toBe(true);

  selectCountry("출발 국가", "대한민국 (KOR)");
  expect(destination.textContent).toContain("일본");
  expect(submit.hasAttribute("disabled")).toBe(false);

  selectCountry("도착 국가", "미국 (USA)");
  expect(destination.textContent).toContain("미국");
  expect(submit.hasAttribute("disabled")).toBe(false);
});

test("국가 목록은 키보드로 선택하고 Escape와 외부 클릭으로 닫는다", async () => {
  await openApp("/lookup");
  const origin = screen.getByRole("combobox", { name: "출발 국가" });
  origin.focus();
  fireEvent.keyDown(origin, { key: "ArrowDown" });
  expect(screen.getByRole("listbox", { name: "출발 국가" })).toBeTruthy();
  fireEvent.keyDown(origin, { key: "End" });
  fireEvent.keyDown(origin, { key: "Enter" });
  expect(origin.textContent).toContain("대한민국");
  expect(screen.queryByRole("listbox", { name: "출발 국가" })).toBeNull();
  expect(document.activeElement).toBe(origin);

  fireEvent.click(origin);
  fireEvent.keyDown(origin, { key: "Home" });
  fireEvent.keyDown(origin, { key: "Escape" });
  expect(origin.textContent).toContain("대한민국");
  expect(screen.queryByRole("listbox", { name: "출발 국가" })).toBeNull();

  fireEvent.click(origin);
  fireEvent.pointerDown(
    screen.getByRole("heading", { name: "의약품 반입 조회" })
  );
  expect(screen.queryByRole("listbox", { name: "출발 국가" })).toBeNull();
  expectNoSavedLookups();
});

test("약을 담아도 제거한 조회 안내 문구를 표시하지 않는다", async () => {
  await openApp("/lookup");
  await prepareTicket();
  await addMedication("A");
  expect(
    screen.queryByText(
      "여정과 약 목록을 확인한 뒤 아래 버튼으로 조회해 주세요."
    )
  ).toBeNull();
  expect(
    screen
      .getByRole("button", { name: "티켓 뜯고 조회하기" })
      .hasAttribute("disabled")
  ).toBe(false);
});

test("STEP 1이 기본 선택되며 3단계 모두 자유롭게 열고 다시 누르면 접힌다", async () => {
  await openApp("/lookup");
  expect(screen.getByText(/STEP 0 \/ 3/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "간략 검색" })).toBeNull();
  expect(screen.queryByRole("button", { name: "상세 검색" })).toBeNull();
  expect(screen.queryByRole("button", { name: /여행 신분/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /보유 서류 정보/ })).toBeNull();
  expect(screen.getByRole("combobox", { name: "출발 국가" })).toBeTruthy();
  const steps = screen.getAllByRole("button", { name: /^STEP [1-3]/ });
  expect(steps).toHaveLength(3);
  for (const step of steps) {
    expect(step.hasAttribute("disabled")).toBe(false);
    if (step.getAttribute("aria-expanded") !== "true") {
      fireEvent.click(step);
    }
    expect(
      screen.getAllByRole("button", { name: /^STEP [1-3]/, expanded: true })
    ).toEqual([step]);
    fireEvent.click(step);
    expect(
      screen.queryAllByRole("button", { name: /^STEP [1-3]/, expanded: true })
    ).toEqual([]);
  }
  const detailsStep = steps[2];
  fireEvent.click(detailsStep);
  const panel = document.getElementById(
    detailsStep.getAttribute("aria-controls")!
  );
  expect(panel?.getAttribute("aria-hidden")).toBe("false");
  expect(panel?.textContent).toContain(
    "STEP 2에서 가져갈 약을 먼저 담아 주세요."
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(
    screen.queryByRole("button", { name: /다음 단계/, hidden: true })
  ).toBeNull();
  expect(
    screen
      .getByRole("button", { name: "티켓 뜯고 조회하기" })
      .hasAttribute("disabled")
  ).toBe(true);
});

test("국가와 약을 입력해 조회하면 상세 판정 결과를 표시한다", async () => {
  vi.useFakeTimers();
  await openApp("/lookup");
  await prepareTicket();
  await addMedication("A");
  expect(screen.queryByRole("textbox", { name: /수량/ })).toBeNull();
  click(/STEP 3.*약 상세 정보/);
  const qtyInput = screen.getByRole("textbox", {
    name: "예시 의약품 A 500mg 수량",
  }) as HTMLInputElement;
  expect(qtyInput.value).toBe("");
  click("예시 의약품 A 500mg 수량 증가");
  expect(qtyInput.value).toBe("1");
  click("예시 의약품 A 500mg 수량 증가");
  expect(qtyInput.value).toBe("2");
  click("예시 의약품 A 500mg 수량 감소");
  expect(qtyInput.value).toBe("1");
  expect(screen.getByText(/STEP 3 \/ 3/)).toBeTruthy();
  fireEvent.change(qtyInput, { target: { value: "" } });
  expect(screen.getByText(/STEP 2 \/ 3/)).toBeTruthy();
  click("티켓 뜯고 조회하기");
  const confirmDialog = screen.getByRole("dialog", {
    name: "수량 없이 조회할까요?",
  });
  expect(confirmDialog.textContent).toContain(
    "정확한 반입 기준 확인이 어려울 수 있어요"
  );
  fireEvent.click(within(confirmDialog).getByRole("button", { name: "취소" }));
  expect(screen.queryByRole("progressbar")).toBeNull();
  click("티켓 뜯고 조회하기");
  fireEvent.click(
    within(
      screen.getByRole("dialog", { name: "수량 없이 조회할까요?" })
    ).getByRole("button", { name: "확인" })
  );
  expect(screen.getByText(/STEP 3 \/ 3/)).toBeTruthy();
  expect(screen.getByText("입력 완료")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(screen.getByTestId("current-pathname").textContent).toBe("/results");

  click("예시 의약품 A 500mg 약 봉투 판정 결과 열기");
  const dialog = screen.getByRole("dialog", { name: "판정 상세 결과" });
  expect(within(dialog).getByText("일본")).toBeTruthy();
  expect(requestsTo("POST /api/assessments")[0].body).toEqual({
    destination: "JP",
    medications: [{ medicationId: expect.any(String) }],
    // 시연용으로 1일 복용량을 1회분으로 고정해 보낸다. 단위를 모르면 보내지 않는다.
    answers: [
      {
        questionId: expect.stringMatching(/^medication\.dailyDose:/),
        value: { amount: 1, unit: expect.any(String) },
      },
    ],
  });
});

test("국가 목록은 페이지가 스크롤되어도 선택할 수 있다", async () => {
  await openApp("/lookup");
  fireEvent.click(screen.getByRole("combobox", { name: "출발 국가" }));
  fireEvent.scroll(window);
  fireEvent.click(
    within(screen.getByRole("listbox", { name: "출발 국가" })).getByRole(
      "option",
      {
        name: "대한민국 (KOR)",
      }
    )
  );
  expect(
    screen.getByRole("combobox", { name: "출발 국가" }).textContent
  ).toContain("대한민국");
  expect(screen.queryByRole("listbox", { name: "출발 국가" })).toBeNull();
});

test("판정이 실패하면 결과로 가지 않고 입력 화면에서 오류를 안내한다", async () => {
  vi.useFakeTimers();
  api.assessFails = true;
  await openApp("/lookup");
  await prepareTicket();
  await addMedication("A");
  click("티켓 뜯고 조회하기");
  click("확인");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(screen.getByTestId("current-pathname").textContent).toBe("/lookup");
  expect(screen.getByRole("alert").textContent).toContain("판정하지 못했어요");
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(
    screen
      .getByRole("button", { name: "티켓 뜯고 조회하기" })
      .hasAttribute("disabled")
  ).toBe(false);
  expect(requestsTo("POST /api/assessments")).toHaveLength(1);
});

test("조회 기록 카드를 열면 상세를 불러와 그때의 판정 결과를 보여 준다", async () => {
  await openApp();
  await login();
  await settle();
  fireEvent.click(screen.getByRole("link", { name: "기록" }));
  await settle();
  fireEvent.click(
    screen.getAllByRole("button", { name: /조회 기록 결과 다시 보기/ })[0]
  );
  await settle();
  expect(screen.getByTestId("current-pathname").textContent).toBe(
    "/results/00000000-0000-4000-8000-000000000200"
  );
  expect(
    screen.getByRole("button", {
      name: "예시 의약품 A 500mg 약 봉투 판정 결과 열기",
    })
  ).toBeTruthy();
  expect(requestsTo("GET /api/assessments/history/:historyId")).toHaveLength(1);
});

test("잘못된 비밀번호는 안내하고 로그인 화면에 머문다", async () => {
  await openApp();
  await login("wrong-password");
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(
    within(screen.getByRole("dialog")).getByRole("status").textContent
  ).toContain("맞지 않아요");
  expect(screen.queryByRole("navigation")).toBeNull();
});

test("계정 만들기는 이름·이메일·비밀번호를 보내 가입하고 바로 로그인한다", async () => {
  await openApp();
  click(/로그인하고 기록 저장하기/);
  click(/계정 만들기/);
  fireEvent.change(screen.getByLabelText("이름"), {
    target: { value: "새 여행자" },
  });
  fireEvent.change(screen.getByLabelText("이메일 주소"), {
    target: { value: "new@yakgwa.kr" },
  });
  fireEvent.change(screen.getByLabelText("비밀번호"), {
    target: { value: "long-enough-pass" },
  });
  click("가입하기");
  await settle();
  expect(requestsTo("POST /api/auth/signup")[0].body).toEqual({
    name: "새 여행자",
    email: "new@yakgwa.kr",
    password: "long-enough-pass",
  });
  expect(screen.getByRole("navigation")).toBeTruthy();
});

test("로그인한 회원이 로고를 누르면 조회 페이지로 이동한다", async () => {
  await openApp();
  await login();
  fireEvent.click(screen.getByRole("link", { name: "기록" }));
  expect(screen.getByTestId("current-pathname").textContent).toBe("/history");
  fireEvent.click(screen.getByRole("link", { name: "약과 조회 페이지" }));
  expect(screen.getByTestId("current-pathname").textContent).toBe("/lookup");
});

test("비회원이 로고를 누르면 시작 화면으로 이동한다", async () => {
  await openApp("/lookup");
  fireEvent.click(screen.getByRole("link", { name: "약과 시작 화면" }));
  expect(screen.getByTestId("current-pathname").textContent).toBe("/");
});

test("새로고침해도 서버 세션으로 로그인이 이어져 보호된 경로에 머문다", async () => {
  onApi("GET /api/auth/me", () =>
    jsonResponse({ id: crypto.randomUUID(), email: "a@b.kr", name: "김여행" })
  );
  await openApp("/history");
  expect(screen.getByTestId("current-pathname").textContent).toBe("/history");
  expect(screen.getByRole("navigation")).toBeTruthy();
});

test("비회원 내 정보 화면 로그인은 조회 입력을 보존하고 회원 프로필을 표시한다", async () => {
  await openApp("/lookup");
  await prepareTicket();
  await addMedication("A");
  const navigation = screen.getByRole("navigation", { name: "페이지 이동" });
  expect(
    within(navigation)
      .getAllByRole("link")
      .map((link) => link.textContent)
  ).toEqual(["조회", "내 정보"]);
  expect(within(navigation).queryByRole("button")).toBeNull();

  fireEvent.click(within(navigation).getByRole("link", { name: "내 정보" }));
  const loginButton = screen.getByRole("button", {
    name: "로그인하고 기록 저장하기",
  });
  loginButton.focus();
  fireEvent.click(loginButton);
  click("닫기");
  expect(document.activeElement).toBe(loginButton);
  fireEvent.click(loginButton);
  fireEvent.change(screen.getByLabelText("이메일 주소"), {
    target: { value: "traveler@yakgwa.kr" },
  });
  fireEvent.change(screen.getByLabelText("비밀번호"), {
    target: { value: "demo-pass-1" },
  });
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "약과 로그인" })).getByRole(
      "button",
      { name: "로그인" }
    )
  );
  await settle();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByTestId("current-pathname").textContent).toBe("/profile");

  fireEvent.click(within(navigation).getByRole("link", { name: "조회" }));
  expect(
    screen.getByRole("heading", { name: "예시 의약품 A 500mg" })
  ).toBeTruthy();
  click(/STEP 1.*출발지 및 도착지/);
  expect(
    screen.getByRole("combobox", { name: "출발 국가" }).textContent
  ).toContain("대한민국");
  expect(
    screen.getByRole("combobox", { name: "도착 국가" }).textContent
  ).toContain("일본");
  expect(requestsTo("POST /api/auth/login")).toHaveLength(1);
  expect(requestsTo("POST /api/assessments")).toHaveLength(0);
});
test("회원이 결과 URL을 새로고침해도 재판정 없이 해당 기록만 복원한다", async () => {
  vi.useFakeTimers();
  onApi("GET /api/auth/me", () =>
    jsonResponse({ id: crypto.randomUUID(), email: "a@b.kr", name: "김여행" })
  );
  const first = await openApp("/lookup");
  await prepareTicket();
  await addMedication("A");
  click("티켓 뜯고 조회하기");
  click("확인");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  const path = screen.getByTestId("current-pathname").textContent!;
  expect(path).toMatch(/^\/results\/[\da-f-]+$/);
  expect(requestsTo("GET /api/assessments/history/:historyId")).toHaveLength(0);
  first.unmount();
  await openApp(path);
  expect(screen.getByTestId("current-pathname").textContent).toBe(path);
  expect(
    screen.getByRole("heading", { name: "약 봉투별 반입 조회 결과" })
  ).toBeTruthy();
  expect(requestsTo("GET /api/assessments/history/:historyId")).toHaveLength(1);
  expect(requestsTo("POST /api/assessments")).toHaveLength(1);
});

test("비회원은 기록 탭이 없고 회원 결과 주소에서 기록을 요청하지 않는다", async () => {
  await openApp("/results/00000000-0000-4000-8000-000000000200");
  expect(screen.getByTestId("current-pathname").textContent).toBe("/lookup");
  expect(screen.queryByRole("link", { name: "기록" })).toBeNull();
  expect(requestsTo("GET /api/assessments/history/:historyId")).toHaveLength(0);
  expectNoSavedLookups();
});

test("삭제된 회원 결과는 다른 판정을 대신 표시하지 않고 기록 화면으로 돌아간다", async () => {
  onApi("GET /api/auth/me", () =>
    jsonResponse({ id: crypto.randomUUID(), email: "a@b.kr", name: "김여행" })
  );
  await openApp("/results/00000000-0000-4000-8000-000000000299");
  expect(screen.getByTestId("current-pathname").textContent).toBe("/history");
  expect(requestsTo("POST /api/assessments")).toHaveLength(0);
});

test.each(["이용약관", "개인정보처리방침 · 면책 고지"])(
  "내 정보에서 %s 모달을 열고 닫는다",
  async (title) => {
    await openApp("/profile");
    click(title);
    const dialog = screen.getByRole("dialog", { name: title });
    expect(within(dialog).queryByText(/검토 중인 초안/)).toBeNull();
    click("확인");
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  }
);

test("문의를 접수할 수 없을 때 입력 내용을 유지한다", async () => {
  await openApp("/profile");
  click("1:1 문의하기 · 오류 제보");
  expect(screen.queryByText(/지금은 문의 내용을/)).toBeNull();
  const send = screen.getByRole("button", { name: "보내기" });
  expect(send.hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByLabelText("오류 제보"));
  const input = screen.getByLabelText("문의 내용") as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: "조회 화면 오류" } });
  fireEvent.click(send);
  expect(screen.getByRole("alert").textContent).toContain("전송되지 않았어요");
  expect(input.value).toBe("조회 화면 오류");
});
