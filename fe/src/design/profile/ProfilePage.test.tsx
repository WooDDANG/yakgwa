import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, test } from "vitest";
import { DemoProvider } from "../model/DemoProvider";
import { useDemo } from "../model/useDemo";
import ProfilePage from "../pages/ProfilePage";

function ProfileHarness() {
  const { session, histories, profileName, caution } = useDemo();
  return (
    <>
      <span data-testid="account-state">
        {session ?? "none"} / {histories.length} / {profileName} /{" "}
        {String(caution)}
      </span>
      <Routes>
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/" element={<p>시작 화면</p>} />
      </Routes>
    </>
  );
}

function openProfile() {
  return render(
    <MemoryRouter initialEntries={["/profile"]}>
      <DemoProvider>
        <ProfileHarness />
      </DemoProvider>
    </MemoryRouter>
  );
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function login() {
  click("로그인하고 기록 저장하기");
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "로그인",
    })
  );
}

test("비회원 내 정보는 개인정보를 숨기고 계정 작업을 막으며 로그인 후 같은 화면을 연다", () => {
  openProfile();
  expect(screen.queryByText("traveler@yakgwa.kr")).toBeNull();
  expect(
    screen.queryByRole("heading", { name: /내 복용약 보관함/ })
  ).toBeNull();
  for (const label of ["초기화", "로그아웃", "탈퇴"]) {
    expect(
      (screen.getByRole("button", { name: label }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  }
  click("이용약관");
  expect(screen.getByRole("status").textContent).toContain("준비 중");
  login();
  expect(screen.getByText("traveler@yakgwa.kr")).toBeTruthy();
  expect(
    screen.getByRole("heading", { name: /내 복용약 보관함/ })
  ).toBeTruthy();
  expect(screen.getByTestId("account-state").textContent).toContain(
    "member / 6"
  );
  expect(fetch).not.toHaveBeenCalled();
});

test("프로필 편집은 이름만 수정하며 취소하면 기존 이름을 유지한다", () => {
  openProfile();
  login();
  click("프로필 편집");
  fireEvent.change(screen.getByLabelText("여행자 이름"), {
    target: { value: "새여행" },
  });
  expect(screen.queryByRole("switch")).toBeNull();
  click("취소");
  expect(screen.getByTestId("account-state").textContent).toContain(
    "김여행 / true"
  );
  click("프로필 편집");
  fireEvent.change(screen.getByLabelText("여행자 이름"), {
    target: { value: "새여행" },
  });
  expect(screen.queryByRole("switch")).toBeNull();
  click("저장하기");
  expect(screen.getByTestId("account-state").textContent).toContain(
    "새여행 / true"
  );
  expect(fetch).not.toHaveBeenCalled();
});

test("탈퇴는 확인 전 데이터를 유지하고 확인 후 예시 계정과 기록을 초기화한다", () => {
  openProfile();
  login();
  click("탈퇴");
  click("취소");
  expect(screen.getByTestId("account-state").textContent).toContain(
    "member / 6"
  );
  click("탈퇴");
  click("탈퇴하기");
  expect(screen.getByText("시작 화면")).toBeTruthy();
  expect(screen.getByTestId("account-state").textContent).toBe(
    "none / 0 / 김여행 / true"
  );
  expect(fetch).not.toHaveBeenCalled();
});
