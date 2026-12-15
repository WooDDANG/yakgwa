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
async function prepareTicket(mode = "상세 검색") {
  click(mode);
  selectCountry("도착 국가", "일본 (JPN)");
  if (mode === "상세 검색") {
    click(/STEP 2.*여행 신분 및 체류 기간/);
    click("출장");
    click("14일");
  }
  click(/STEP [23].*소지 예정 약 목록/);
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

test("시작·로그인 메뉴를 숨기고 비회원에게 조회·안내만 표시한다", async () => {
  await openApp();
  expect(screen.queryByRole("navigation")).toBeNull();
  click(/로그인하고 기록 저장하기/);
  expect(screen.queryByRole("navigation")).toBeNull();
  click("비밀번호 찾기");
  expect(
    within(screen.getByRole("dialog")).getByRole("status").textContent
  ).toContain("비밀번호");
  click("닫기");
  click("비회원으로 바로 시작하기");
  const nav = screen.getByRole("navigation");
  expect(
    within(nav)
      .getAllByRole("link")
      .map((link) => link.textContent)
  ).toEqual(["조회", "안내"]);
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
  ).toEqual(["조회", "기록", "안내", "내 정보"]);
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

test.each(["간략 검색", "상세 검색"])(
  "%s는 해당 입력 흐름을 거치며 약을 담거나 빼면 즉시 조회 가능 상태가 바뀐다",
  async (mode) => {
    await openApp();
    click("비회원으로 바로 시작하기");
    expect(screen.getByText("STEP 1 / 5")).toBeTruthy();
    await prepareTicket(mode);
    expect(
      screen.getByText(mode === "간략 검색" ? "STEP 2 / 2" : "STEP 3 / 5")
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /약 목록 확인/ })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: /^(티켓 뜯고 )?조회하기$/ })
        .hasAttribute("disabled")
    ).toBe(true);
    await addMedication("A");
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
  }
);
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
  expect(screen.getByTestId("current-pathname").textContent).toBe("/results");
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
  expect(screen.getByTestId("current-pathname").textContent).toBe("/results");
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
  click(/STEP 3.*소지 예정 약 목록/);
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
  click(/STEP 3.*소지 예정 약 목록/);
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

test("여행 신분과 체류 기간은 빈 상태에서 직접 입력하며 기간 변경을 조회 가능 상태에 반영한다", async () => {
  await openApp("/lookup");
  selectCountry("도착 국가", "일본 (JPN)");
  click(/STEP 3.*소지 예정 약 목록/);
  await addMedication("A");
  const submit = screen.getByRole("button", { name: "티켓 뜯고 조회하기" });
  expect(submit.hasAttribute("disabled")).toBe(true);

  click(/STEP 2.*여행 신분 및 체류 기간/);
  expect(screen.getByText("STEP 2 / 5")).toBeTruthy();
  expect(screen.queryByLabelText("입국 예정일")).toBeNull();
  const duration = screen.getByRole("spinbutton", {
    name: "체류 기간",
  }) as HTMLInputElement;
  expect(duration.value).toBe("");
  for (const purpose of ["관광", "출장", "유학", "거주"]) {
    expect(
      screen.getByRole("button", { name: purpose }).getAttribute("aria-pressed")
    ).toBe("false");
  }
  for (const days of ["3일", "5일", "14일"]) {
    expect(
      screen.getByRole("button", { name: days }).getAttribute("aria-pressed")
    ).toBe("false");
  }
  click("5일");
  expect(submit.hasAttribute("disabled")).toBe(true);
  click("관광");
  expect(screen.getByText(/5일 \(2026.12.25 – 12.29\)/)).toBeTruthy();
  expect(submit.hasAttribute("disabled")).toBe(false);
  for (const value of ["", "0", "-1", "1.5"]) {
    fireEvent.change(duration, { target: { value } });
    expect(submit.hasAttribute("disabled")).toBe(true);
  }
  fireEvent.change(duration, { target: { value: "1" } });
  expect(submit.hasAttribute("disabled")).toBe(false);
  click("14일");
  expect(duration.value).toBe("14");
  expect(screen.getByText(/14일 \(2026.12.25 – 2027.01.07\)/)).toBeTruthy();
  expect(submit.hasAttribute("disabled")).toBe(false);
  click(/STEP 4.*약 상세 정보/);
  expect(submit.hasAttribute("disabled")).toBe(false);
  click(/STEP 5.*보유 서류 정보/);
  expect(submit.hasAttribute("disabled")).toBe(false);
});

test("약과 여행 정보를 먼저 입력해도 출발·도착 국가가 모두 있어야 조회할 수 있다", async () => {
  await openApp("/lookup");
  click(/STEP 3.*소지 예정 약 목록/);
  await addMedication("A");
  click(/STEP 2.*여행 신분 및 체류 기간/);
  click("출장");
  const submit = screen.getByRole("button", { name: "티켓 뜯고 조회하기" });
  expect(submit.hasAttribute("disabled")).toBe(true);
  click("3일");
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

test("검색 방식은 STEP 1과 함께 접히고 여정 수정 시 기존 선택으로 다시 열린다", async () => {
  await openApp("/lookup");
  click("상세 검색");
  selectCountry("도착 국가", "일본 (JPN)");
  click(/STEP 2.*여행 신분 및 체류 기간/);

  expect(screen.queryByRole("heading", { name: "검색 방식" })).toBeNull();
  expect(screen.queryByRole("button", { name: "상세 검색" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "출발 국가" })).toBeNull();
  expect(screen.getByText("STEP 2 / 5")).toBeTruthy();

  click(/STEP 1.*출발지 및 도착지/);
  expect(
    screen
      .getByRole("button", { name: "상세 검색" })
      .getAttribute("aria-pressed")
  ).toBe("true");
  expect(
    screen.getByRole("combobox", { name: "출발 국가" }).textContent
  ).toContain("대한민국");
  expect(
    screen.getByRole("combobox", { name: "도착 국가" }).textContent
  ).toContain("일본");
  click("간략 검색");
  click(/STEP 2.*소지 예정 약 목록/);
  expect(screen.queryByRole("spinbutton", { name: "체류 기간" })).toBeNull();
  expect(screen.getByText("STEP 2 / 2")).toBeTruthy();
  await addMedication("A");
  click(/STEP 2.*소지 예정 약 목록/);
  expect(screen.queryByRole("button", { name: "간략 검색" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "검색 방식" })).toBeNull();
  expect(
    screen
      .getByRole("button", { name: "티켓 뜯고 조회하기" })
      .hasAttribute("disabled")
  ).toBe(false);
});

test.each(["간략 검색", "상세 검색"])(
  "%s는 출발 국가가 BE가 정한 한 곳뿐이고 도착 목록에는 지원 국가만 나온다",
  async (mode) => {
    await openApp("/lookup");
    click(mode);
    const optionsOf = (label: string) =>
      within(screen.getByRole("listbox", { name: label }))
        .getAllByRole("option")
        .map((option) => option.getAttribute("aria-label"));
    fireEvent.click(screen.getByRole("combobox", { name: "출발 국가" }));
    expect(optionsOf("출발 국가")).toEqual([
      "출발 국가 선택",
      "대한민국 (KOR)",
    ]);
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
  }
);

test.each(["간략 검색", "상세 검색"])(
  "%s는 출발을 해제하면 도착값을 유지한 채 조회를 막고 다시 고르면 조회할 수 있다",
  async (mode) => {
    await openApp("/lookup");
    await prepareTicket(mode);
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
  }
);

test("국가 목록은 키보드로 선택하고 Escape와 외부 클릭으로 닫는다", async () => {
  await openApp("/lookup");
  click("상세 검색");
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

test("상세 검색과 STEP 1이 기본 선택되며 빈 단계도 자유롭게 열되 항상 한 단계는 열려 있다", async () => {
  await openApp("/lookup");
  expect(screen.getByText("STEP 1 / 5")).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: "상세 검색" })
      .getAttribute("aria-pressed")
  ).toBe("true");
  expect(screen.getByRole("combobox", { name: "출발 국가" })).toBeTruthy();
  const steps = screen.getAllByRole("button", { name: /^STEP [1-5]/ });
  expect(steps).toHaveLength(5);
  for (const step of steps) {
    expect(step.hasAttribute("disabled")).toBe(false);
    fireEvent.click(step);
    expect(
      screen.getAllByRole("button", { name: /^STEP [1-5]/, expanded: true })
    ).toEqual([step]);
    fireEvent.click(step);
    expect(
      screen.getAllByRole("button", { name: /^STEP [1-5]/, expanded: true })
    ).toEqual([step]);
  }
  for (const step of steps.slice(3)) {
    fireEvent.click(step);
    const panel = document.getElementById(step.getAttribute("aria-controls")!);
    expect(panel?.getAttribute("aria-hidden")).toBe("false");
    expect(panel?.textContent).toBe("");
  }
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

  click(/STEP 1.*출발지 및 도착지/);
  click("간략 검색");
  expect(screen.getByText("STEP 1 / 2")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /여행 신분/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /약 상세 정보/ })).toBeNull();
  click(/STEP 1.*출발지 및 도착지/);
  expect(screen.getByRole("combobox", { name: "출발 국가" })).toBeTruthy();
  click(/STEP 2.*소지 예정 약 목록/);
  click(/STEP 2.*소지 예정 약 목록/);
  expect(
    screen.getAllByRole("button", { name: /^STEP [12]/, expanded: true })
  ).toHaveLength(1);
  expect(
    screen.getByRole("combobox", { name: "약 이름 또는 성분 검색" })
  ).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: /다음 단계/, hidden: true })
  ).toBeNull();
});

test("모드를 바꿔도 국가와 약을 보존하며 간략 검색은 숨겨진 체류 입력에 영향받지 않는다", async () => {
  vi.useFakeTimers();
  await openApp("/lookup");
  await prepareTicket("상세 검색");
  await addMedication("A");
  click(/STEP 2.*여행 신분 및 체류 기간/);
  fireEvent.change(screen.getByRole("spinbutton", { name: "체류 기간" }), {
    target: { value: "0" },
  });
  expect(
    screen
      .getByRole("button", { name: "티켓 뜯고 조회하기" })
      .hasAttribute("disabled")
  ).toBe(true);

  click(/STEP 1.*출발지 및 도착지/);
  click("간략 검색");
  expect(
    screen.getByRole("combobox", { name: "출발 국가" }).textContent
  ).toContain("대한민국");
  expect(
    screen.getByRole("combobox", { name: "도착 국가" }).textContent
  ).toContain("일본");
  click(/STEP 2.*소지 예정 약 목록/);
  expect(
    screen.getByRole("heading", { name: "예시 의약품 A 500mg" })
  ).toBeTruthy();
  expect(screen.queryByRole("spinbutton", { name: "체류 기간" })).toBeNull();
  expect(
    screen
      .getByRole("button", { name: "티켓 뜯고 조회하기" })
      .hasAttribute("disabled")
  ).toBe(false);

  click(/STEP 1.*출발지 및 도착지/);
  click("상세 검색");
  expect(
    screen
      .getByRole("button", { name: "티켓 뜯고 조회하기" })
      .hasAttribute("disabled")
  ).toBe(true);
  click(/STEP 2.*여행 신분 및 체류 기간/);
  expect(
    (screen.getByRole("spinbutton", { name: "체류 기간" }) as HTMLInputElement)
      .value
  ).toBe("");
  click(/STEP 3.*소지 예정 약 목록/);
  expect(
    screen
      .getByRole("button", { name: "티켓 뜯고 조회하기" })
      .hasAttribute("disabled")
  ).toBe(true);
  expect(screen.queryByRole("alert")).toBeNull();

  click(/STEP 1.*출발지 및 도착지/);
  click("간략 검색");
  click(/STEP 2.*소지 예정 약 목록/);
  click("티켓 뜯고 조회하기");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(screen.getByTestId("current-pathname").textContent).toBe("/results");

  click("예시 의약품 A 500mg 약 봉투 판정 결과 열기");
  const dialog = screen.getByRole("dialog", { name: "판정 상세 결과" });
  expect(within(dialog).getByText("일본")).toBeTruthy();
  expect(within(dialog).queryByText(/출장|0일 체류/)).toBeNull();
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
  click("간략 검색");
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
  expect(screen.getByTestId("current-pathname").textContent).toBe("/results");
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

test("상세 검색의 여행 정보는 판정 요청에 함께 보낸다", async () => {
  vi.useFakeTimers();
  await openApp();
  await login();
  await prepareTicket();
  await addMedication("A");
  click("티켓 뜯고 조회하기");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(requestsTo("POST /api/assessments")[0].body).toMatchObject({
    trip: { purpose: "출장", stayDays: 14, startDate: expect.any(String) },
  });
});

test("새로고침해도 서버 세션으로 로그인이 이어져 보호된 경로에 머문다", async () => {
  onApi("GET /api/auth/me", () =>
    jsonResponse({ id: crypto.randomUUID(), email: "a@b.kr", name: "김여행" })
  );
  await openApp("/history");
  expect(screen.getByTestId("current-pathname").textContent).toBe("/history");
  expect(screen.getByRole("navigation")).toBeTruthy();
});

test("비회원 상단 로그인은 조회 입력과 현재 경로를 보존하고 회원 메뉴를 표시한다", async () => {
  await openApp("/lookup");
  await prepareTicket("간략 검색");
  await addMedication("A");
  const navigation = screen.getByRole("navigation", { name: "페이지 이동" });
  expect(within(navigation).queryByRole("link", { name: "기록" })).toBeNull();
  expect(
    within(navigation).queryByRole("link", { name: "내 정보" })
  ).toBeNull();
  const loginButton = within(navigation).getByRole("button", {
    name: "로그인 창 열기",
  });
  expect(navigation.lastElementChild).toBe(loginButton);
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
  expect(screen.getByTestId("current-pathname").textContent).toBe("/lookup");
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
  expect(within(navigation).getByRole("link", { name: "기록" })).toBeTruthy();
  expect(
    within(navigation).getByRole("link", { name: "내 정보" })
  ).toBeTruthy();
  expect(requestsTo("POST /api/auth/login")).toHaveLength(1);
  expect(requestsTo("POST /api/assessments")).toHaveLength(0);
});
