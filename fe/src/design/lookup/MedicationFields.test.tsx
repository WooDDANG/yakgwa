import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { emptyTrip } from "../model/fixtures";
import MedicationFields from "./MedicationFields";

function TicketMedicationFields() {
  const [trip, setTrip] = useState(emptyTrip);
  return (
    <div data-lookup-scroll="true">
      <MedicationFields
        trip={trip}
        onChange={(items) => setTrip((current) => ({ ...current, items }))}
        notify={() => {}}
      />
    </div>
  );
}

function mockGeometry(
  inputTop: number,
  regionTop: number,
  regionBottom: number
) {
  const geometry = {
    input: new DOMRect(0, inputTop, 300, 40),
    region: new DOMRect(0, regionTop, 400, regionBottom - regionTop),
  };
  vi.stubGlobal("innerHeight", 768);
  // jsdom에는 레이아웃이 없으므로 브라우저가 측정하는 경계와 목록 높이만 대체한다.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.matches('[role="combobox"]')) return geometry.input;
      if (this.matches("[data-lookup-scroll]")) return geometry.region;
      return new DOMRect();
    }
  );
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.matches('[role="listbox"]') ? 234 : 0;
    }
  );
  return geometry;
}

function openMedicationResults() {
  render(<TicketMedicationFields />);
  const input = screen.getByRole("combobox", {
    name: "약 이름 또는 성분 검색",
  });
  fireEvent.focus(input);
  return {
    input,
    list: screen.getByRole("listbox", { name: "의약품 검색 결과" }),
  };
}

function expectHeightWithin(list: HTMLElement, availableHeight: number) {
  expect(list.style.maxHeight).not.toBe("");
  expect(Number.parseFloat(list.style.maxHeight)).toBeGreaterThan(0);
  expect(Number.parseFloat(list.style.maxHeight)).toBeLessThanOrEqual(
    availableHeight
  );
}

test("약 검색 목록은 티켓 아래 공간에 맞춰 줄어들어도 마지막 약을 키보드로 담을 수 있다", () => {
  mockGeometry(300, 180, 566);
  const { input, list } = openMedicationResults();

  expectHeightWithin(list, 218);
  expect(list.classList.contains("top-[calc(100%+8px)]")).toBe(true);
  for (let index = 0; index < 3; index += 1) {
    fireEvent.keyDown(input, { key: "ArrowDown" });
  }
  const lastOption = within(list).getByRole("option", {
    name: /예시 의약품 D 10mg/,
  });
  expect(input.getAttribute("aria-activedescendant")).toBe(lastOption.id);
  fireEvent.keyDown(input, { key: "Enter" });

  expect(screen.queryByRole("listbox")).toBeNull();
  expect(
    within(screen.getByRole("list", { name: "담은 약 목록" })).getByRole(
      "heading",
      { name: "예시 의약품 D 10mg" }
    )
  ).toBeTruthy();
});

test("티켓 스크롤과 화면 높이 변경 뒤 약 검색 목록의 방향과 높이를 다시 맞춘다", () => {
  const geometry = mockGeometry(490, 350, 566);
  const { input, list } = openMedicationResults();

  expectHeightWithin(list, 132);
  expect(list.classList.contains("bottom-[calc(100%+8px)]")).toBe(true);

  geometry.input = new DOMRect(0, 390, 300, 40);
  fireEvent.scroll(input.closest("[data-lookup-scroll]")!);
  expectHeightWithin(list, 128);
  expect(list.classList.contains("top-[calc(100%+8px)]")).toBe(true);

  vi.stubGlobal("innerHeight", 450);
  fireEvent.resize(window);
  expectHeightWithin(list, 32);
  expect(list.classList.contains("bottom-[calc(100%+8px)]")).toBe(true);
  expect(input.getAttribute("aria-expanded")).toBe("true");
});

test("화면 위로 벗어난 티켓 부분을 제외하고 약 검색 목록이 열릴 공간을 고른다", () => {
  mockGeometry(70, -300, 310);
  const { list } = openMedicationResults();

  expectHeightWithin(list, 192);
  expect(list.classList.contains("top-[calc(100%+8px)]")).toBe(true);
});
