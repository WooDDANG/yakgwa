import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { jsonResponse, onApi } from "../test/apiMock";
import { renderApp, searchFor, tylenol } from "../test/render";

const tacenol = {
  ...tylenol,
  medicationId: "00000000-0000-4000-8000-000000000002",
  productName: "타세놀8시간이알서방정",
};
const zyrtec = {
  ...tylenol,
  medicationId: "00000000-0000-4000-8000-000000000003",
  productName: "지르텍정",
};

function searchInput() {
  return screen.getByRole("combobox", { name: "약 이름 또는 성분 검색" });
}

function press(key: string) {
  fireEvent.keyDown(searchInput(), { key });
}

/** 검색 입력이 가리키는 결과의 접근 가능한 이름 */
function activeOptionName() {
  const id = searchInput().getAttribute("aria-activedescendant");
  if (!id) return null;
  return document.getElementById(id)?.getAttribute("aria-label") ?? null;
}

async function showResults(medications: unknown[]) {
  onApi("GET /api/medications", () => jsonResponse({ medications }));
  renderApp();
  searchFor("타");
  return screen.findByRole("listbox", { name: "의약품 검색 결과" });
}

test("검색 입력은 결과 목록을 여닫는 combobox로 상태를 알린다", async () => {
  onApi("GET /api/medications", () => jsonResponse({ medications: [tylenol] }));
  renderApp();

  expect(searchInput().getAttribute("aria-expanded")).toBe("false");
  searchFor("타");

  const listbox = await screen.findByRole("listbox", {
    name: "의약품 검색 결과",
  });
  expect(searchInput().getAttribute("aria-expanded")).toBe("true");
  expect(searchInput().getAttribute("aria-controls")).toBe(listbox.id);
  expect(searchInput().getAttribute("aria-activedescendant")).toBeNull();
});

test("방향키·Home·End로 가리키는 검색 결과가 바뀐다", async () => {
  await showResults([tylenol, tacenol, zyrtec]);

  press("ArrowDown");
  expect(activeOptionName()).toBe("타이레놀정500밀리그램 추가");
  press("ArrowDown");
  expect(activeOptionName()).toBe("타세놀8시간이알서방정 추가");
  press("End");
  expect(activeOptionName()).toBe("지르텍정 추가");
  press("ArrowDown");
  expect(activeOptionName()).toBe("타이레놀정500밀리그램 추가");
  press("ArrowUp");
  expect(activeOptionName()).toBe("지르텍정 추가");
  press("Home");
  expect(activeOptionName()).toBe("타이레놀정500밀리그램 추가");
});

test("Enter를 누르면 가리키는 의약품을 담은 약 목록에 추가한다", async () => {
  await showResults([tylenol, tacenol]);

  press("ArrowDown");
  press("ArrowDown");
  press("Enter");

  const list = screen.getByRole("region", { name: /추가한 약 목록/ });
  expect(within(list).getByText("타세놀8시간이알서방정")).toBeTruthy();
  expect(within(list).queryByText("타이레놀정500밀리그램")).toBeNull();
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("이미 추가한 결과는 aria-disabled로 알리고 Enter로 다시 추가하지 않는다", async () => {
  await showResults([tylenol]);
  press("ArrowDown");
  press("Enter");

  searchFor("타");
  const option = await screen.findByRole("option", {
    name: "타이레놀정500밀리그램 이미 추가됨",
  });
  expect(option.getAttribute("aria-disabled")).toBe("true");

  press("ArrowDown");
  expect(activeOptionName()).toBe("타이레놀정500밀리그램 이미 추가됨");
  press("Enter");

  const list = screen.getByRole("region", { name: /추가한 약 목록/ });
  expect(within(list).getAllByText("타이레놀정500밀리그램")).toHaveLength(1);
  expect(screen.getByRole("listbox")).toBeTruthy();
});

test("Esc를 누르면 검색 결과가 닫히고 초점은 검색 입력에 남는다", async () => {
  await showResults([tylenol]);
  searchInput().focus();
  press("ArrowDown");

  press("Escape");

  expect(screen.queryByRole("listbox")).toBeNull();
  expect(searchInput().getAttribute("aria-expanded")).toBe("false");
  expect(searchInput().getAttribute("aria-activedescendant")).toBeNull();
  expect(document.activeElement).toBe(searchInput());
  expect((searchInput() as HTMLInputElement).value).toBe("타");
});

test("마우스로 검색 결과를 누르면 그 의약품을 추가한다", async () => {
  await showResults([tylenol]);

  fireEvent.click(
    screen.getByRole("option", { name: "타이레놀정500밀리그램 추가" })
  );

  const list = screen.getByRole("region", { name: /추가한 약 목록/ });
  expect(within(list).getByText("타이레놀정500밀리그램")).toBeTruthy();
});
