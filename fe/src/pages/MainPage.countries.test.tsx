import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { japan, jsonResponse, korea, onApi } from "../test/apiMock";
import { renderApp } from "../test/render";

const thailand = { code: "TH", code3: "THA", name: "태국" };

test("출발 국가는 대한민국으로 고정하고, 도착 국가는 BE가 지원하는 목적지에서만 고른다", async () => {
  onApi("GET /api/countries", () =>
    jsonResponse({ origin: korea, destinations: [japan, thailand] })
  );
  renderApp();

  const destination = (await screen.findByRole("combobox", {
    name: "도착 국가",
  })) as HTMLSelectElement;
  expect(destination.value).toBe("JP");
  expect(screen.queryByRole("combobox", { name: "출발 국가" })).toBeNull();
  const trip = screen.getByRole("region", { name: "여행 국가와 최근 검색" });
  expect(within(trip).getByText("대한민국")).toBeTruthy();

  const options = within(destination).getAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual(["일본", "태국"]);

  fireEvent.change(destination, { target: { value: "TH" } });
  expect(destination.value).toBe("TH");
  expect(within(trip).getByText("THA")).toBeTruthy();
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
