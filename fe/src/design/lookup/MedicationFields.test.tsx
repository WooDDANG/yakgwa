import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { installFakeApi } from "../test/fakeApi";
import { emptyTrip } from "../model/catalog";
import MedicationFields from "./MedicationFields";

beforeEach(() => {
  installFakeApi();
});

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

async function openMedicationResults() {
  render(<TicketMedicationFields />);
  const input = screen.getByRole("combobox", {
    name: "약 이름 또는 성분 검색",
  });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "예시 의약품" } });
  await screen.findAllByRole("option");
  return {
    input,
    list: screen.getByRole("listbox", { name: "의약품 검색 결과" }),
  };
}

function expectHeightWithin(
  list: HTMLElement,
  availableHeight: number,
  smallerSideHeight: number
) {
  const maxHeight = Number.parseFloat(getComputedStyle(list).maxHeight);
  expect(maxHeight).toBeGreaterThan(smallerSideHeight);
  expect(maxHeight).toBeLessThanOrEqual(availableHeight);
}

test("약 검색 목록은 티켓 아래 공간에 맞춰 줄어들어도 마지막 약을 키보드로 담을 수 있다", async () => {
  mockGeometry(300, 180, 566);
  const { input, list } = await openMedicationResults();

  expectHeightWithin(list, 218, 112);
  for (let index = 0; index < 4; index += 1) {
    fireEvent.keyDown(input, { key: "ArrowDown" });
  }
  const lastOption = within(list).getByRole("option", {
    name: /예시 의약품 D 10mg/,
  });
  expect(input.getAttribute("aria-activedescendant")).toBe(lastOption.id);
  fireEvent.keyDown(input, { key: "Enter" });

  expect(screen.getByRole("listbox")).toBeTruthy();
  expect((input as HTMLInputElement).value).toBe("예시 의약품");
  expect(
    within(screen.getByRole("listbox")).queryByRole("option", {
      name: /예시 의약품 D 10mg/,
    })
  ).toBeNull();
  expect(
    within(screen.getByRole("list", { name: "담은 약 목록" })).getByRole(
      "heading",
      { name: "예시 의약품 D 10mg" }
    )
  ).toBeTruthy();
});

test("검색창을 누르면 입력 없이도 약 전체 목록을 가나다순 최대 20개로 표시한다", async () => {
  render(<TicketMedicationFields />);
  const input = screen.getByRole("combobox", {
    name: "약 이름 또는 성분 검색",
  });
  fireEvent.focus(input);
  const options = await screen.findAllByRole("option");
  expect(options).toHaveLength(4);
  expect(options[0].getAttribute("aria-selected")).toBe("false");
  expect(options[0].className).not.toContain("bg-pass-bg");
  expect(options.map((option) => option.textContent)).toEqual(
    expect.arrayContaining([
      expect.stringContaining("예시 의약품 A 500mg"),
      expect.stringContaining("예시 의약품 B 200mg"),
      expect.stringContaining("예시 의약품 C 20mg"),
      expect.stringContaining("예시 의약품 D 10mg"),
    ])
  );
  expect(screen.queryByText("약 이름이나 성분을 입력해 주세요.")).toBeNull();
});

test("티켓 스크롤과 화면 높이 변경 뒤 약 검색 목록의 방향과 높이를 다시 맞춘다", async () => {
  const geometry = mockGeometry(490, 350, 566);
  const { input, list } = await openMedicationResults();

  expectHeightWithin(list, 132, 28);

  geometry.input = new DOMRect(0, 390, 300, 40);
  fireEvent.scroll(input.closest("[data-lookup-scroll]")!);
  expectHeightWithin(list, 128, 32);

  vi.stubGlobal("innerHeight", 450);
  fireEvent.resize(window);
  expectHeightWithin(list, 32, 12);
  expect(input.getAttribute("aria-expanded")).toBe("true");
});

test("화면 위로 벗어난 티켓 부분을 제외하고 약 검색 목록이 열릴 공간을 고른다", async () => {
  mockGeometry(70, -300, 310);
  const { list } = await openMedicationResults();

  expectHeightWithin(list, 192, 62);
});

function stubPhotoShrink() {
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ width: 2000, height: 1000, close: vi.fn() }))
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
    "data:image/jpeg;base64,QUJD"
  );
}
function pickPhoto() {
  fireEvent.change(screen.getByLabelText("약 사진 선택"), {
    target: {
      files: [new File(["x"], "box.jpg", { type: "image/jpeg" })],
    },
  });
}

test("사진을 줄여 보내고 찾은 약을 골라 담는다", async () => {
  stubPhotoShrink();
  render(<TicketMedicationFields />);
  pickPhoto();
  const loading = screen.getByRole("dialog", { name: "약 사진 분석 중" });
  expect(within(loading).queryByRole("button")).toBeNull();
  expect(within(loading).getByRole("status").textContent).toContain(
    "사진 속 약을 찾고 있어요"
  );
  const candidate = await screen.findByRole("button", {
    name: /예시 의약품 B.*담기/,
  });
  expect(screen.queryByRole("dialog", { name: "약 사진 분석 중" })).toBeNull();
  const call = vi
    .mocked(fetch)
    .mock.calls.find(([url]) => String(url).endsWith("/photo-search"));
  expect(JSON.parse(String(call?.[1]?.body))).toEqual({
    image: "QUJD",
    mime: "image/jpeg",
  });
  fireEvent.click(candidate);
  expect(
    within(screen.getByRole("list", { name: "담은 약 목록" })).getByText(
      /예시 의약품 B/
    )
  ).toBeTruthy();
  expect(screen.queryByRole("region", { name: "사진으로 찾은 약" })).toBeNull();
});

test("사진을 읽지 못하면 오류를 알리고 입력은 그대로 둔다", async () => {
  stubPhotoShrink();
  const notify = vi.fn();
  installFakeApi().photoFails = true;
  render(
    <MedicationFields trip={emptyTrip()} onChange={() => {}} notify={notify} />
  );
  pickPhoto();
  expect(screen.getByRole("dialog", { name: "약 사진 분석 중" })).toBeTruthy();
  await vi.waitFor(() => expect(notify).toHaveBeenCalled());
  expect(screen.queryByRole("dialog", { name: "약 사진 분석 중" })).toBeNull();
  expect(notify.mock.calls[0][0]).toContain("사진을 읽지 못했어요");
  expect(screen.getByRole("button", { name: "사진 추가" })).toBeTruthy();
});

test("담은 약 목록의 약품명을 누르면 약품 상세 정보 모달을 연다", async () => {
  await openMedicationResults();
  fireEvent.click(
    screen.getByRole("button", { name: /예시 의약품 A 500mg.*담기/ })
  );
  const pickedList = screen.getByRole("list", { name: "담은 약 목록" });
  fireEvent.click(
    within(pickedList).getByRole("button", { name: "예시 의약품 A 500mg" })
  );
  const dialog = await screen.findByRole("dialog", { name: "약품 상세 정보" });
  expect(within(dialog).getByText("예시 의약품 A 500mg")).toBeTruthy();
});
