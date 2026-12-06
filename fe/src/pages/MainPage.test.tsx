import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { jsonResponse, onApi, requestsTo } from "../test/apiMock";
import { renderApp, searchFor, tylenol } from "../test/render";

test("상품명으로 검색하면 BE 검색 결과를 함량·제형·업체명과 함께 보여 준다", async () => {
  onApi("GET /api/medications", () => jsonResponse({ medications: [tylenol] }));
  renderApp();

  searchFor("타이레놀");

  const results = await screen.findByRole("region", {
    name: "의약품 검색 결과",
  });
  const option = await within(results).findByRole("button", {
    name: /타이레놀정500밀리그램/,
  });
  expect(option.textContent).toContain("paracetamol 500mg");
  expect(option.textContent).toContain("정제");
  expect(option.textContent).toContain("한국존슨앤드존슨");
  const [request] = requestsTo("GET /api/medications");
  expect(request.url.searchParams.get("q")).toBe("타이레놀");
});

test("BE 응답을 기다리는 동안 검색 중임을 안내한다", async () => {
  onApi("GET /api/medications", () => new Promise(() => {}));
  renderApp();

  searchFor("타이레놀");

  const results = await screen.findByRole("region", {
    name: "의약품 검색 결과",
  });
  expect(within(results).getByText("의약품을 찾는 중이에요.")).toBeTruthy();
});

test.each([
  {
    situation: "일치하는 품목이 없으면",
    respond: () => jsonResponse({ medications: [] }),
    message: "일치하는 의약품이 없어요. 상품명을 다시 확인해 주세요.",
  },
  {
    situation: "검색어가 올바르지 않으면(400)",
    respond: () => jsonResponse({ code: "INVALID_SEARCH_QUERY" }, 400),
    message: "검색어를 1~100자로 입력해 주세요.",
  },
  {
    situation: "정책 버전을 사용할 수 없으면(503)",
    respond: () => jsonResponse({ code: "POLICY_RELEASE_UNAVAILABLE" }, 503),
    message:
      "지금은 의약품 정보를 확인할 수 없어요. 잠시 후 다시 시도해 주세요.",
  },
  {
    situation: "서버에 연결할 수 없으면",
    respond: () => Promise.reject(new TypeError("Failed to fetch")),
    message: "서버에 연결하지 못했어요. 네트워크 상태를 확인해 주세요.",
  },
  {
    situation: "프록시가 BE에 닿지 못하면(502)",
    respond: () => new Response("Bad Gateway", { status: 502 }),
    message: "서버에 연결하지 못했어요. 네트워크 상태를 확인해 주세요.",
  },
  {
    situation: "프록시가 BE 응답을 기다리다 끊기면(504)",
    respond: () => new Response("Gateway Timeout", { status: 504 }),
    message: "서버에 연결하지 못했어요. 네트워크 상태를 확인해 주세요.",
  },
])(
  "$situation 검색 결과에 그 상황을 안내한다",
  async ({ respond, message }) => {
    onApi("GET /api/medications", respond);
    renderApp();

    searchFor("없는약");

    const results = await screen.findByRole("region", {
      name: "의약품 검색 결과",
    });
    expect(await within(results).findByText(message)).toBeTruthy();
  }
);

test("형식이 손상된 최근 검색 기록은 화면을 깨뜨리지 않고 무시한다", () => {
  window.localStorage.setItem(
    "yakgwa:recent-searches:v2",
    JSON.stringify([
      {
        departure: "KR",
        destination: "JP",
        medications: [{ ...tylenol, strengths: [null] }],
      },
      {
        departure: "KR",
        destination: "JP",
        medications: [{ medicationId: "x", productName: "y", strengths: [] }],
      },
    ])
  );

  renderApp();

  expect(screen.getByText("최근 검색 기록이 없어요.")).toBeTruthy();
});

test("이전 검색어의 늦은 응답이 최신 검색 결과를 덮어쓰지 않는다", async () => {
  const tacenol = {
    ...tylenol,
    medicationId: "00000000-0000-4000-8000-000000000002",
    productName: "타세놀8시간이알서방정",
  };
  let respondToFirstSearch: (response: Response) => void = () => {};
  onApi("GET /api/medications", ({ url }) =>
    url.searchParams.get("q") === "타"
      ? new Promise((resolve) => {
          respondToFirstSearch = resolve;
        })
      : jsonResponse({ medications: [tylenol] })
  );
  renderApp();

  searchFor("타");
  await waitFor(() =>
    expect(requestsTo("GET /api/medications")).toHaveLength(1)
  );
  searchFor("타이레놀");
  await screen.findByRole("button", { name: "타이레놀정500밀리그램 추가" });

  respondToFirstSearch(jsonResponse({ medications: [tacenol] }));
  await new Promise((resolve) => setTimeout(resolve, 50));

  expect(
    screen.getByRole("button", { name: "타이레놀정500밀리그램 추가" })
  ).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "타세놀8시간이알서방정 추가" })
  ).toBeNull();
});

test("담은 약에 제품 사진이 있으면 보여 주고, 없으면 기본 이미지를 보여 준다", async () => {
  const zyrtec = {
    ...tylenol,
    medicationId: "00000000-0000-4000-8000-000000000003",
    productName: "지르텍정",
    imageUrl: "https://cdn.example.com/medications/zyrtec.png",
  };
  const ezn6 = {
    ...tylenol,
    medicationId: "00000000-0000-4000-8000-000000000004",
    productName: "이지엔6이브연질캡슐",
    imageUrl: null,
  };
  onApi("GET /api/medications", () =>
    jsonResponse({ medications: [zyrtec, ezn6, tylenol] })
  );
  renderApp();

  for (const name of [
    "지르텍정",
    "이지엔6이브연질캡슐",
    "타이레놀정500밀리그램",
  ]) {
    searchFor("정");
    fireEvent.click(
      await screen.findByRole("button", { name: `${name} 추가` })
    );
  }

  const list = screen.getByRole("region", { name: /추가한 약 목록/ });
  const photo = within(list).getByRole("img", { name: "지르텍정 제품 사진" });
  expect(photo.getAttribute("src")).toBe(
    "https://cdn.example.com/medications/zyrtec.png"
  );
  for (const name of ["이지엔6이브연질캡슐", "타이레놀정500밀리그램"]) {
    const item = within(list).getByRole("heading", { name }).closest("li")!;
    expect(
      within(item).getByRole("img", { name: "제품 사진 없음" })
    ).toBeTruthy();
  }
});

test("빈 목록으로 시작하고, 검색 결과를 고르면 담은 약 목록에 추가한다", async () => {
  onApi("GET /api/medications", () => jsonResponse({ medications: [tylenol] }));
  renderApp();

  const list = screen.getByRole("region", { name: /추가한 약 목록/ });
  expect(within(list).getByText("아직 추가한 약이 없어요.")).toBeTruthy();

  searchFor("타이레놀");
  fireEvent.click(
    await screen.findByRole("button", { name: "타이레놀정500밀리그램 추가" })
  );

  expect(within(list).getByText("1개")).toBeTruthy();
  const item = within(list).getByRole("heading", {
    name: "타이레놀정500밀리그램",
  });
  expect(item.closest("li")?.textContent).toContain(
    "paracetamol 500mg/tablet · 정제 · 한국존슨앤드존슨"
  );
  expect(screen.queryByRole("region", { name: "의약품 검색 결과" })).toBeNull();
});
