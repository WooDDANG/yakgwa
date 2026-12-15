import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, test } from "vitest";
import { DemoProvider } from "../model/DemoProvider";
import { useDemo } from "../model/useDemo";
import type { DemoPass } from "../model/types";
import ResultsPage from "./ResultsPage";
import EvidenceDisclosure from "./EvidenceDisclosure";

const pass: DemoPass = {
  id: "result-preview",
  createdAt: "2026-12-12T00:00:00Z",
  trip: {
    mode: "detailed",
    origin: "KR",
    destination: "JP",
    purpose: "관광",
    stayDays: 5,
    startDate: "2026-12-25",
    items: [
      { medicationId: "sample-a", quantity: "10" },
      { medicationId: "sample-b", quantity: "24" },
      { medicationId: "sample-c", quantity: "31" },
      { medicationId: "sample-d", quantity: "7" },
    ],
  },
};

function ResultExample() {
  const { openPass, result } = useDemo();
  return (
    <>
      {result ? (
        <ResultsPage />
      ) : (
        <button onClick={() => openPass(pass)}>예시 결과 열기</button>
      )}
    </>
  );
}

function openResults() {
  render(
    <MemoryRouter>
      <DemoProvider>
        <ResultExample />
      </DemoProvider>
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole("button", { name: "예시 결과 열기" }));
}

function summary(name: string) {
  return within(screen.getByRole("region", { name: name + " 판정 요약" }));
}

test("기존 네 판정 상태를 세 가지 시안 그룹으로 합산하고 금지 약부터 나열한다", () => {
  openResults();
  const counts = within(
    screen.getByRole("list", { name: "판정 상태별 약품 수" })
  ).getAllByRole("listitem");
  expect(counts.map((item) => item.textContent)).toEqual([
    "반입 금지1종",
    "확인 필요2종",
    "반입 가능1종",
  ]);
  expect(screen.getAllByRole("article")[0].getAttribute("aria-label")).toBe(
    "예시 의약품 C 20mg 조회 결과"
  );
  expect(screen.getAllByRole("article")).toHaveLength(4);
});

test("두 상세 링크는 선택한 같은 약과 입력 수량으로 서로 다른 모달을 열고 닫힌 뒤 초점을 돌려준다", () => {
  openResults();
  const name = "예시 의약품 C 20mg";
  const openMedication = summary(name).getByRole("button", {
    name: name + " 약품 정보 상세보기",
  });
  openMedication.focus();
  fireEvent.click(openMedication);
  const medicationDialog = screen.getByRole("dialog", {
    name: "약품 상세 정보",
  });
  expect(within(medicationDialog).getByText(name)).toBeTruthy();
  expect(within(medicationDialog).getByText("약과 예시 제약사")).toBeTruthy();
  fireEvent.click(
    within(medicationDialog).getByRole("button", { name: "닫기" })
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(openMedication);

  fireEvent.click(
    summary(name).getByRole("button", { name: name + " 판정 결과 상세보기" })
  );
  const assessmentDialog = screen.getByRole("dialog", {
    name: "판정 상세 결과",
  });
  expect(within(assessmentDialog).getByText(name)).toBeTruthy();
  expect(within(assessmentDialog).getByText("31정")).toBeTruthy();
  expect(within(assessmentDialog).getByText("대한민국")).toBeTruthy();
  expect(within(assessmentDialog).getByText("일본")).toBeTruthy();
  fireEvent(assessmentDialog, new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("근거는 처음에 모두 펼치고 각 항목을 독립적으로 접거나 열며 없는 원문은 준비 중으로 안내한다", () => {
  openResults();
  const name = "예시 의약품 C 20mg";
  fireEvent.click(
    summary(name).getByRole("button", { name: name + " 판정 결과 상세보기" })
  );
  const dialog = within(screen.getByRole("dialog", { name: "판정 상세 결과" }));
  for (const title of ["금지 성분 포함", "성분 총량 확인", "복용 기간 확인"]) {
    expect(dialog.getByRole("region", { name: title + " 근거" })).toBeTruthy();
    expect(
      dialog
        .getByRole("button", { name: title + " 근거 접기" })
        .getAttribute("aria-expanded")
    ).toBe("true");
  }
  fireEvent.click(
    dialog.getByRole("button", { name: "금지 성분 포함 근거 접기" })
  );
  expect(
    dialog.queryByRole("region", { name: "금지 성분 포함 근거" })
  ).toBeNull();
  expect(
    dialog.getByRole("region", { name: "성분 총량 확인 근거" })
  ).toBeTruthy();
  expect(
    dialog.getByRole("region", { name: "복용 기간 확인 근거" })
  ).toBeTruthy();

  fireEvent.click(
    dialog.getByRole("button", { name: "금지 성분 포함 근거 펼치기" })
  );
  const evidence = within(
    dialog.getByRole("region", { name: "금지 성분 포함 근거" })
  );
  expect(evidence.queryByRole("link")).toBeNull();
  fireEvent.click(evidence.getByRole("button", { name: "원문 링크 →" }));
  expect(evidence.getByRole("status").textContent).toContain("준비 중");
});
test("실제 주소가 있는 근거는 새 탭 링크를 제공한다", () => {
  render(
    <EvidenceDisclosure
      tone="review"
      reason={{
        id: "source",
        title: "출처 확인",
        description: "검증용 설명",
        evidence: [
          {
            title: "검증용 출처",
            quote: "검증용 인용",
            url: "https://example.test/source",
          },
        ],
      }}
    />
  );

  const link = screen.getByRole("link", {
    name: "검증용 출처 원문 링크 (새 탭)",
  });
  expect(link.getAttribute("href")).toBe("https://example.test/source");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toContain("noopener");
});
