import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { japan, jsonResponse, korea, onApi } from "../test/apiMock";
import { renderApp } from "../test/render";

const thailand = { code: "TH", code3: "THA", name: "태국" };
const vietnam = { code: "VN", code3: "VNM", name: "베트남" };
const taiwan = { code: "TW", code3: "TWN", name: "대만" };

test("출발 국가는 대한민국으로 고정하고, 도착 국가는 BE가 지원하는 목적지에서만 고른다", async () => {
  onApi("GET /api/countries", () =>
    jsonResponse({ origin: korea, destinations: [japan, thailand] })
  );
  renderApp();

  const destination = await screen.findByRole("combobox", {
    name: "도착 국가",
  });
  expect(destination.textContent).toContain("일본");
  expect(screen.queryByRole("combobox", { name: "출발 국가" })).toBeNull();
  const trip = screen.getByRole("region", { name: "여행 국가와 최근 검색" });
  expect(within(trip).getByText("대한민국")).toBeTruthy();

  fireEvent.click(destination);
  const options = screen.getAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual([
    "일본JPN",
    "태국THA",
  ]);

  fireEvent.click(options[1]);
  expect(destination.textContent).toContain("태국");
});

test("지원 국가를 불러오지 못하면 조회를 막고 다시 시도할 수 있다", async () => {
  let attempts = 0;
  onApi("GET /api/countries", () => {
    attempts += 1;
    return attempts === 1
      ? jsonResponse({ code: "POLICY_RELEASE_UNAVAILABLE" }, 503)
      : jsonResponse({ origin: korea, destinations: [japan] });
  });
  renderApp();

  expect(
    await screen.findByText("지원 국가를 불러오지 못했어요.")
  ).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "조회" }) as HTMLButtonElement).disabled
  ).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));

  expect(
    await screen.findByRole("combobox", { name: "도착 국가" })
  ).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "조회" }) as HTMLButtonElement).disabled
  ).toBe(false);
});

test("도착 국가 목록에서 같은 글자를 반복해 누르면 일치하는 다음 국가로 순환하고, 가리키는 국가가 보이도록 스크롤한다", async () => {
  const scrolled: Element[] = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (
    this: Element
  ) {
    scrolled.push(this);
  });
  onApi("GET /api/countries", () =>
    jsonResponse({
      origin: korea,
      destinations: [japan, thailand, vietnam, taiwan],
    })
  );
  renderApp();

  const destination = await screen.findByRole("combobox", {
    name: "도착 국가",
  });
  const activeName = () =>
    document.getElementById(
      destination.getAttribute("aria-activedescendant") ?? ""
    )?.textContent;

  fireEvent.keyDown(destination, { key: "t" });
  expect(activeName()).toBe("태국THA");
  fireEvent.keyDown(destination, { key: "t" });
  expect(activeName()).toBe("대만TWN");
  fireEvent.keyDown(destination, { key: "t" });
  expect(activeName()).toBe("태국THA");
  expect(scrolled.at(-1)?.textContent).toBe("태국THA");

  fireEvent.keyDown(destination, { key: "ArrowDown" });
  expect(activeName()).toBe("베트남VNM");
  expect(scrolled.at(-1)?.textContent).toBe("베트남VNM");
});
