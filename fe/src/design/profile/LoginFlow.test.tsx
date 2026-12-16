import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { expect, test } from "vitest";
import { DemoProvider } from "../model/DemoProvider";
import { installFakeApi } from "../test/fakeApi";
import { jsonResponse, onApi, requestsTo } from "../../test/apiMock";
import DesignHeader from "../components/DesignHeader";
import LandingPage from "../pages/LandingPage";
import ProfilePage from "../pages/ProfilePage";

function renderAuth(initialPath = "/profile") {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <DemoProvider>
        <DesignHeader />
        <Routes>
          <Route path="/profile" element={<ProfilePage />} />
          <Route
            path="/lookup"
            element={<Link to="/profile">프로필로 이동</Link>}
          />
          <Route
            path="/"
            element={
              <>
                <LandingPage />
                <Link to="/profile">프로필 다시 보기</Link>
              </>
            }
          />
        </Routes>
      </DemoProvider>
    </MemoryRouter>
  );
}

function credentials(email: string, password = "demo-pass-1") {
  const dialog = within(screen.getByRole("dialog", { name: "약과 로그인" }));
  fireEvent.change(dialog.getByLabelText("이메일 주소"), {
    target: { value: email },
  });
  fireEvent.change(dialog.getByLabelText("비밀번호"), {
    target: { value: password },
  });
  return dialog;
}

test("로그인 실패는 모달에 남고 재시도 성공 후 현재 프로필 화면을 유지한다", async () => {
  installFakeApi();
  onApi("GET /api/auth/me", () => jsonResponse({ code: "UNAUTHORIZED" }, 401));
  renderAuth();
  fireEvent.click(
    await screen.findByRole("button", { name: "로그인하고 기록 저장하기" })
  );
  let dialog = credentials("traveler@yakgwa.kr", "wrong-password");
  fireEvent.click(dialog.getByRole("button", { name: "로그인" }));
  expect(
    await dialog.findByText("이메일 또는 비밀번호가 맞지 않아요.")
  ).toBeTruthy();
  dialog = credentials("traveler@yakgwa.kr");
  fireEvent.click(dialog.getByRole("button", { name: "로그인" }));
  await screen.findByText("traveler@yakgwa.kr");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("heading", { name: "내 정보" })).toBeTruthy();
  expect(requestsTo("POST /api/auth/login")).toHaveLength(2);
});

test("회원가입 중복 이메일 오류를 표시하고 새 계정의 서버 응답을 프로필에 반영한다", async () => {
  installFakeApi();
  onApi("GET /api/auth/me", () => jsonResponse({ code: "UNAUTHORIZED" }, 401));
  renderAuth();
  fireEvent.click(
    await screen.findByRole("button", { name: "로그인하고 기록 저장하기" })
  );
  let dialog = credentials("traveler@yakgwa.kr");
  fireEvent.click(dialog.getByRole("button", { name: /계정 만들기/ }));
  fireEvent.change(dialog.getByLabelText("이름"), {
    target: { value: "새회원" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "가입하기" }));
  expect(await dialog.findByText("이미 가입한 이메일이에요.")).toBeTruthy();
  onApi("POST /api/auth/signup", ({ body }) =>
    jsonResponse({
      id: "new-account",
      name: (body as { name: string }).name,
      email: (body as { email: string }).email,
    })
  );
  dialog = credentials("new@example.com");
  fireEvent.click(dialog.getByRole("button", { name: "가입하기" }));
  await screen.findByText("new@example.com");
  expect(screen.getByRole("heading", { name: "새회원" })).toBeTruthy();
  expect(requestsTo("POST /api/auth/signup")[1].body).toEqual({
    name: "새회원",
    email: "new@example.com",
    password: "demo-pass-1",
  });
});

test.each([false, true])(
  "늦은 최초 세션 응답은 새 로그인이나 이후 로그아웃 상태를 되돌리지 않는다 (로그아웃: %s)",
  async (logout) => {
    installFakeApi();
    let restore!: (response: Response) => void;
    onApi(
      "GET /api/auth/me",
      () =>
        new Promise<Response>((resolve) => {
          restore = resolve;
        })
    );
    renderAuth("/");
    fireEvent.click(
      screen.getByRole("button", { name: "로그인하고 기록 저장하기" })
    );
    const dialog = credentials("traveler@yakgwa.kr");
    fireEvent.click(dialog.getByRole("button", { name: "로그인" }));
    fireEvent.click(await screen.findByRole("link", { name: "프로필로 이동" }));
    await screen.findByText("traveler@yakgwa.kr");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    if (logout) {
      fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
      await screen.findByRole("link", { name: "프로필 다시 보기" });
    }
    await act(async () =>
      restore(jsonResponse({ name: "이전계정", email: "old@example.com" }))
    );
    expect(screen.queryByText("old@example.com")).toBeNull();
    if (logout) {
      fireEvent.click(screen.getByRole("link", { name: "프로필 다시 보기" }));
      expect(
        screen.getByRole("button", { name: "로그인하고 기록 저장하기" })
      ).toBeTruthy();
    } else {
      expect(screen.getByText("traveler@yakgwa.kr")).toBeTruthy();
    }
  }
);
