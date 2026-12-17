import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, expect, test } from "vitest";
import { DemoProvider } from "../model/DemoProvider";
import { installFakeApi } from "../test/fakeApi";
import { jsonResponse, onApi, requestsTo } from "../../test/apiMock";
import ProfilePage from "../pages/ProfilePage";

const account = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "실제여행",
  email: "real@example.com",
};

beforeEach(() => {
  const store = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
    },
  });
});

function openProfile(member = true) {
  installFakeApi();
  onApi("GET /api/auth/me", () =>
    member ? jsonResponse(account) : jsonResponse({ code: "UNAUTHORIZED" }, 401)
  );
  return renderProfile();
}

function renderProfile() {
  return render(
    <MemoryRouter initialEntries={["/profile"]}>
      <DemoProvider>
        <Routes>
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/" element={<p>시작 화면</p>} />
        </Routes>
      </DemoProvider>
    </MemoryRouter>
  );
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

async function ready() {
  await screen.findByRole("heading", { name: account.name });
  await screen.findByText("저장된 의약품 조회 내역 6건 삭제");
}

test("비회원은 계정 작업을 막고 로그인 성공 후 같은 프로필 화면에서 서버 계정 정보를 표시한다", async () => {
  openProfile(false);
  await screen.findByRole("button", { name: "로그인하고 기록 저장하기" });
  expect(screen.queryByText(account.email)).toBeNull();
  expect(
    screen.queryByRole("heading", { name: /내 복용약 보관함/ })
  ).toBeNull();
  for (const label of ["초기화", "로그아웃", "탈퇴"]) {
    expect(
      (screen.getByRole("button", { name: label }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  }
  click("로그인하고 기록 저장하기");
  const dialog = within(screen.getByRole("dialog", { name: "약과 로그인" }));
  fireEvent.change(dialog.getByLabelText("이메일 주소"), {
    target: { value: "traveler@yakgwa.kr" },
  });
  fireEvent.change(dialog.getByLabelText("비밀번호"), {
    target: { value: "demo-pass-1" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "로그인" }));
  await screen.findByText("traveler@yakgwa.kr");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("heading", { name: "내 정보" })).toBeTruthy();
  expect(screen.getByText(/실제 계정에 저장된 정보가 아닙니다/)).toBeTruthy();
  expect(requestsTo("POST /api/auth/login")[0].body).toEqual({
    email: "traveler@yakgwa.kr",
    password: "demo-pass-1",
  });
});

test("이름 편집은 취소 시 요청하지 않고 저장 성공 뒤 서버 이름을 반영한다", async () => {
  openProfile();
  await ready();
  click("프로필 편집");
  fireEvent.change(screen.getByLabelText("여행자 이름"), {
    target: { value: "새여행" },
  });
  expect(screen.queryByRole("switch")).toBeNull();
  click("취소");
  expect(requestsTo("PATCH /api/auth/me")).toHaveLength(0);
  expect(screen.getByRole("heading", { name: account.name })).toBeTruthy();
  click("프로필 편집");
  fireEvent.change(screen.getByLabelText("여행자 이름"), {
    target: { value: " 새여행 " },
  });
  onApi("PATCH /api/auth/me", ({ body }) =>
    jsonResponse({ ...account, name: (body as { name: string }).name })
  );
  click("저장하기");
  await screen.findByRole("heading", { name: "새여행" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(requestsTo("PATCH /api/auth/me")[0].body).toEqual({ name: "새여행" });
  expect(screen.getByText(account.email)).toBeTruthy();
});

test("이름 저장이 실패하면 편집 모달과 원래 계정을 유지하고 오류를 표시한다", async () => {
  openProfile();
  await ready();
  onApi("PATCH /api/auth/me", () => jsonResponse({ code: "INTERNAL" }, 500));
  click("프로필 편집");
  fireEvent.change(screen.getByLabelText("여행자 이름"), {
    target: { value: "저장실패" },
  });
  click("저장하기");
  const dialog = within(screen.getByRole("dialog", { name: "프로필 편집" }));
  expect(await dialog.findByRole("alert")).toBeTruthy();
  expect(screen.getByRole("heading", { name: account.name })).toBeTruthy();
  expect((dialog.getByLabelText("여행자 이름") as HTMLInputElement).value).toBe(
    "저장실패"
  );
});

test("기록 초기화는 삭제 응답과 목록 갱신이 완료된 뒤 모달을 닫는다", async () => {
  openProfile();
  await ready();
  click("초기화");
  click("모두 초기화");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(requestsTo("DELETE /api/assessments/history/:historyId")).toHaveLength(
    6
  );
  expect(screen.getByText("저장된 의약품 조회 내역 0건 삭제")).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "초기화" }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
});

test("기록 삭제가 실패하면 성공으로 닫지 않고 남은 기록과 오류를 보여준다", async () => {
  openProfile();
  await ready();
  onApi("DELETE /api/assessments/history/:historyId", () =>
    jsonResponse({ code: "INTERNAL" }, 500)
  );
  click("초기화");
  click("모두 초기화");
  const dialog = within(
    screen.getByRole("dialog", { name: "검색 기록을 초기화할까요?" })
  );
  expect(await dialog.findByRole("alert")).toBeTruthy();
  expect(screen.getByText("저장된 의약품 조회 내역 6건 삭제")).toBeTruthy();
  expect(screen.queryByText("조회 기록을 모두 비웠어요.")).toBeNull();
});

test("로그아웃 실패 시 계정을 유지하고 성공한 재시도 뒤 시작 화면으로 이동한다", async () => {
  openProfile();
  await ready();
  onApi("POST /api/auth/logout", () => jsonResponse({ code: "INTERNAL" }, 500));
  click("로그아웃");
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "로그아웃" }) as HTMLButtonElement)
        .disabled
    ).toBe(false)
  );
  expect(screen.getByText(account.email)).toBeTruthy();
  expect(screen.queryByText("시작 화면")).toBeNull();
  expect(screen.queryByText("로그아웃했어요.")).toBeNull();
  onApi("POST /api/auth/logout", () => new Response(null, { status: 204 }));
  click("로그아웃");
  await screen.findByText("시작 화면");
  expect(requestsTo("POST /api/auth/logout")).toHaveLength(2);
});

test("미구현 탈퇴는 준비 중 안내만 열고 계정과 기록을 변경하지 않는다", async () => {
  openProfile();
  await ready();
  click("탈퇴");
  const dialog = within(screen.getByRole("dialog", { name: "회원 탈퇴" }));
  expect(dialog.getByText(/회원 탈퇴는 준비 중입니다/)).toBeTruthy();
  expect(dialog.queryByRole("button", { name: "탈퇴하기" })).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "확인" }));
  expect(screen.getByText(account.email)).toBeTruthy();
  expect(screen.getByText("저장된 의약품 조회 내역 6건 삭제")).toBeTruthy();
  expect(requestsTo("DELETE /api/assessments/history/:historyId")).toHaveLength(
    0
  );
  expect(requestsTo("POST /api/auth/logout")).toHaveLength(0);
  expect(requestsTo("PATCH /api/auth/me")).toHaveLength(0);
});

test("세션 확인이 끝나기 전에는 비회원 프로필을 표시하지 않는다", async () => {
  installFakeApi();
  let respond!: (response: Response) => void;
  onApi(
    "GET /api/auth/me",
    () =>
      new Promise<Response>((resolve) => {
        respond = resolve;
      })
  );
  renderProfile();
  expect(screen.getByText("로그인 정보를 확인하고 있어요.")).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "로그인하고 기록 저장하기" })
  ).toBeNull();
  await act(async () => respond(jsonResponse(account)));
  await screen.findByRole("heading", { name: account.name });
  expect(screen.getByText(account.email)).toBeTruthy();
});

test("프로필 사진을 변경하면 저장되고 로그아웃 후 다시 로그인해도 유지된다", async () => {
  const first = openProfile();
  await ready();
  expect(screen.getByAltText("약과 마스코트").getAttribute("src")).toBe(
    "/images/design/profile-mascot.png"
  );

  click("프로필 편집");
  const dialog = within(screen.getByRole("dialog", { name: "프로필 편집" }));
  const radios = dialog.getAllByRole("radio");
  expect(radios).toHaveLength(4);
  expect(radios[0].getAttribute("aria-checked")).toBe("true");

  fireEvent.click(dialog.getByRole("radio", { name: "약과 마스코트 3" }));
  expect(
    dialog
      .getByRole("radio", { name: "약과 마스코트 3" })
      .getAttribute("aria-checked")
  ).toBe("true");
  let savedProfileMascot: string | null = null;
  onApi("PATCH /api/auth/me", ({ body }) => {
    const patch = body as { name?: string; profileMascot?: string };
    if (patch.profileMascot !== undefined)
      savedProfileMascot = patch.profileMascot;
    return jsonResponse({ ...account, profileMascot: savedProfileMascot });
  });
  fireEvent.click(dialog.getByRole("button", { name: "저장하기" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByAltText("약과 마스코트").getAttribute("src")).toBe(
    "/images/design/profile-mascot_3.png"
  );

  onApi("POST /api/auth/logout", () => new Response(null, { status: 204 }));
  click("로그아웃");
  await screen.findByText("시작 화면");
  first.unmount();

  installFakeApi();
  onApi("GET /api/auth/me", () =>
    jsonResponse({ ...account, profileMascot: savedProfileMascot })
  );
  renderProfile();
  await ready();
  expect(screen.getByAltText("약과 마스코트").getAttribute("src")).toBe(
    "/images/design/profile-mascot_3.png"
  );
});
