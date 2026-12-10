import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { japan, jsonResponse, korea, onApi, requestsTo } from "../test/apiMock";
import {
  assessmentResult,
  ezn6,
  historyDetail,
  historySummary,
} from "../test/assessmentFixtures";
import { renderApp, searchFor, tylenol } from "../test/render";

const firstHistoryId = "11111111-1111-4111-8111-111111111111";
const secondHistoryId = "22222222-2222-4222-8222-222222222222";

function recentHistory() {
  return screen.getByRole("complementary", { name: "최근 검색 기록" });
}

test("메인 화면은 서버의 최근 조회 기록 2개를 보여 주고, 누르면 그 목적지·약 목록·수량을 불러온다", async () => {
  onApi("GET /api/assessments/history", () =>
    jsonResponse({
      histories: [
        historySummary(firstHistoryId),
        historySummary(secondHistoryId, { medicationCount: 1 }),
      ],
      nextCursor: "next",
    })
  );
  onApi("GET /api/medications/:medicationId", ({ params }) =>
    jsonResponse(params.medicationId === ezn6.medicationId ? ezn6 : tylenol)
  );
  onApi("GET /api/assessments/history/:historyId", ({ params }) =>
    jsonResponse(
      historyDetail(params.historyId, [
        { medicationId: tylenol.medicationId, quantity: 20, unit: "tablet" },
        // 단위 없이 수량만 보낸 기록도 수량을 버리지 않고 기본 단위로 채운다.
        { medicationId: ezn6.medicationId, quantity: 3 },
      ])
    )
  );
  renderApp();

  const restore = await within(recentHistory()).findByRole("button", {
    name: "최근 검색 1: 일본, 약 2개 불러오기",
  });
  expect(
    requestsTo("GET /api/assessments/history")[0].url.searchParams.get("limit")
  ).toBe("2");
  expect(
    within(recentHistory()).getAllByRole("button", { name: /최근 검색/ })
  ).toHaveLength(2);

  fireEvent.click(restore);

  const list = screen.getByRole("region", { name: /추가한 약 목록/ });
  expect(
    await within(list).findByRole("heading", { name: tylenol.productName })
  ).toBeTruthy();
  expect(
    within(list).getByRole("heading", { name: ezn6.productName })
  ).toBeTruthy();
  expect(
    (screen.getByRole("combobox", { name: "도착 국가" }) as HTMLSelectElement)
      .value
  ).toBe("JP");
  expect(
    requestsTo("GET /api/assessments/history/:historyId")[0].params.historyId
  ).toBe(firstHistoryId);
  const quantity = (productName: string) =>
    (
      within(list).getByRole("spinbutton", {
        name: `${productName} 수량`,
      }) as HTMLInputElement
    ).value;
  expect(quantity(tylenol.productName)).toBe("20");
  expect(quantity(ezn6.productName)).toBe("3");

  // 불러온 그대로 조회하면 당시 수량·단위로 판정을 요청한다.
  onApi("POST /api/assessments", () => jsonResponse(assessmentResult()));
  fireEvent.click(screen.getByRole("button", { name: "조회" }));
  await screen.findByRole("region", { name: "일본 입국 판정 결과" });
  expect(requestsTo("POST /api/assessments")[0].body).toEqual({
    destination: "JP",
    medications: [
      { medicationId: tylenol.medicationId, quantity: 20, unit: "tablet" },
      { medicationId: ezn6.medicationId, quantity: 3, unit: "capsule" },
    ],
  });
});

test("최근 검색 기록을 불러오지 못하면 기록을 찾지 못했다고 안내한다", async () => {
  onApi("GET /api/assessments/history", () =>
    jsonResponse({
      histories: [historySummary(firstHistoryId)],
      nextCursor: null,
    })
  );
  onApi("GET /api/assessments/history/:historyId", () =>
    jsonResponse({ code: "HISTORY_NOT_FOUND" }, 404)
  );
  renderApp();

  fireEvent.click(
    await within(recentHistory()).findByRole("button", {
      name: "최근 검색 1: 일본, 약 2개 불러오기",
    })
  );

  expect(
    await screen.findByText(
      "최근 검색 기록을 불러오지 못했어요. 이미 삭제되었을 수 있어요."
    )
  ).toBeTruthy();
  expect(requestsTo("GET /api/medications/:medicationId")).toHaveLength(0);
});

test("판정이 끝나면 새 기록을 메인 최근 기록에 반영한다", async () => {
  let histories: ReturnType<typeof historySummary>[] = [];
  onApi("GET /api/assessments/history", () =>
    jsonResponse({ histories, nextCursor: null })
  );
  onApi("GET /api/medications", () => jsonResponse({ medications: [tylenol] }));
  onApi("POST /api/assessments", () => {
    histories = [historySummary(firstHistoryId, { medicationCount: 1 })];
    return jsonResponse(assessmentResult());
  });
  renderApp();
  expect(
    await within(recentHistory()).findByText("최근 검색 기록이 없어요.")
  ).toBeTruthy();

  searchFor("타이레놀");
  fireEvent.click(
    await screen.findByRole("option", { name: `${tylenol.productName} 추가` })
  );
  fireEvent.click(screen.getByRole("button", { name: "조회" }));
  await screen.findByRole("region", { name: "일본 입국 판정 결과" });
  fireEvent.click(screen.getByRole("button", { name: "약 목록으로 돌아가기" }));

  await waitFor(() =>
    expect(
      within(recentHistory()).getByRole("button", {
        name: "최근 검색 1: 일본, 약 1개 불러오기",
      })
    ).toBeTruthy()
  );
});

const firstHistory = historySummary(firstHistoryId, {
  medicationCount: 1,
  items: [historySummary(firstHistoryId).items[0]],
});
const secondHistory = historySummary(secondHistoryId, {
  medicationCount: 1,
  items: [historySummary(secondHistoryId).items[1]],
});

/** 약 상세 응답을 테스트가 원하는 순서로 돌려주도록 미뤄 둔다. */
function deferMedicationDetails() {
  const pending = new Map<string, (response: Response) => void>();
  onApi(
    "GET /api/medications/:medicationId",
    ({ params }) =>
      new Promise<Response>((resolve) =>
        pending.set(params.medicationId, resolve)
      )
  );
  /** 약 상세 요청이 나갈 때까지 기다린다(기록 상세를 먼저 불러온 뒤에 나간다). */
  async function requested(medicationId: string) {
    await waitFor(() => expect(pending.has(medicationId)).toBe(true));
  }
  return {
    requested,
    async respond(medicationId: string, response: Response) {
      await requested(medicationId);
      const resolve = pending.get(medicationId)!;
      pending.delete(medicationId);
      resolve(response);
    },
  };
}

async function renderWithRecent(
  ...histories: ReturnType<typeof historySummary>[]
) {
  onApi("GET /api/assessments/history", () =>
    jsonResponse({ histories, nextCursor: null })
  );
  // 불러오기는 기록 상세에서 당시 요청 입력(약 목록)을 먼저 가져온다.
  onApi("GET /api/assessments/history/:historyId", ({ params }) => {
    const history = histories.find(
      ({ historyId }) => historyId === params.historyId
    );
    return history
      ? jsonResponse(
          historyDetail(
            params.historyId,
            history.items.map(({ medicationId }) => ({ medicationId }))
          )
        )
      : jsonResponse({ code: "HISTORY_NOT_FOUND" }, 404);
  });
  renderApp();
  await screen.findByRole("combobox", { name: "도착 국가" });
  return within(recentHistory()).findAllByRole("button", {
    name: /최근 검색/,
  });
}

function addedMedicationNames() {
  const list = screen.getByRole("region", { name: /추가한 약 목록/ });
  return within(list)
    .queryAllByRole("heading", { level: 3 })
    .map((heading) => heading.textContent);
}

test("최근 검색 기록을 불러오는 동안 진행 중임을 보여 준다", async () => {
  const details = deferMedicationDetails();
  const [restore] = await renderWithRecent(firstHistory);

  fireEvent.click(restore);

  expect(within(recentHistory()).getByRole("status").textContent).toBe(
    "최근 검색 기록을 불러오는 중이에요."
  );

  await details.respond(tylenol.medicationId, jsonResponse(tylenol));

  await waitFor(() =>
    expect(addedMedicationNames()).toEqual([tylenol.productName])
  );
  expect(within(recentHistory()).queryByRole("status")).toBeNull();
});

test("최근 검색 기록을 연달아 누르면 먼저 누른 기록의 응답이 늦어도 마지막 기록이 남는다", async () => {
  const details = deferMedicationDetails();
  const [first, second] = await renderWithRecent(firstHistory, secondHistory);

  fireEvent.click(first);
  await details.requested(tylenol.medicationId);
  fireEvent.click(second);
  await details.requested(ezn6.medicationId);
  await details.respond(ezn6.medicationId, jsonResponse(ezn6));
  await waitFor(() =>
    expect(addedMedicationNames()).toEqual([ezn6.productName])
  );

  await details.respond(tylenol.medicationId, jsonResponse(tylenol));

  await waitFor(() =>
    expect(within(recentHistory()).queryByRole("status")).toBeNull()
  );
  expect(addedMedicationNames()).toEqual([ezn6.productName]);
});

test("최근 검색 기록을 불러오는 사이 약 목록을 바꾸면 늦게 온 불러오기 결과는 무시한다", async () => {
  const details = deferMedicationDetails();
  onApi("GET /api/medications", () => jsonResponse({ medications: [ezn6] }));
  const [restore] = await renderWithRecent(firstHistory);

  fireEvent.click(restore);
  await details.requested(tylenol.medicationId);
  searchFor("이지엔");
  fireEvent.click(
    await screen.findByRole("option", { name: `${ezn6.productName} 추가` })
  );
  expect(within(recentHistory()).queryByRole("status")).toBeNull();

  await details.respond(tylenol.medicationId, jsonResponse(tylenol));

  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(addedMedicationNames()).toEqual([ezn6.productName]);
});

test("최근 검색 기록을 불러오는 사이 초기화하면 늦게 온 불러오기 결과는 무시한다", async () => {
  const details = deferMedicationDetails();
  const [restore] = await renderWithRecent(firstHistory);

  fireEvent.click(restore);
  await details.requested(tylenol.medicationId);
  fireEvent.click(screen.getByRole("button", { name: "초기화" }));

  await details.respond(tylenol.medicationId, jsonResponse(tylenol));

  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(addedMedicationNames()).toEqual([]);
});

const restoreFailure =
  "최근 검색 기록의 약 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";

test("최근 검색 기록의 약 일부를 찾을 수 없으면 나머지를 불러오고 빠진 개수를 안내한다", async () => {
  onApi("GET /api/medications/:medicationId", ({ params }) =>
    params.medicationId === tylenol.medicationId
      ? jsonResponse(tylenol)
      : jsonResponse({ code: "MEDICATION_NOT_FOUND" }, 404)
  );
  const [restore] = await renderWithRecent(historySummary(firstHistoryId));

  fireEvent.click(restore);

  expect((await screen.findByRole("alert")).textContent).toBe(
    "최근 검색 기록의 약 중 1개를 찾을 수 없어 나머지만 불러왔어요."
  );
  expect(addedMedicationNames()).toEqual([tylenol.productName]);
});

test("최근 검색 기록의 약을 하나도 찾을 수 없으면 실패를 안내하고 입력을 그대로 둔다", async () => {
  onApi("GET /api/medications/:medicationId", () =>
    jsonResponse({ code: "MEDICATION_NOT_FOUND" }, 404)
  );
  onApi("GET /api/medications", () => jsonResponse({ medications: [ezn6] }));
  const [restore] = await renderWithRecent(historySummary(firstHistoryId));
  searchFor("이지엔");
  fireEvent.click(
    await screen.findByRole("option", { name: `${ezn6.productName} 추가` })
  );

  fireEvent.click(restore);

  expect((await screen.findByRole("alert")).textContent).toBe(restoreFailure);
  expect(addedMedicationNames()).toEqual([ezn6.productName]);
});

test("최근 검색 기록의 약 정보를 서버 오류로 불러오지 못하면 일부만 채우지 않는다", async () => {
  onApi("GET /api/medications/:medicationId", ({ params }) =>
    params.medicationId === tylenol.medicationId
      ? jsonResponse(tylenol)
      : jsonResponse({ code: "POLICY_RELEASE_UNAVAILABLE" }, 503)
  );
  const [restore] = await renderWithRecent(historySummary(firstHistoryId));

  fireEvent.click(restore);

  expect((await screen.findByRole("alert")).textContent).toBe(restoreFailure);
  expect(addedMedicationNames()).toEqual([]);
});

test("최근 검색 기록을 불러오는 사이 도착 국가를 바꾸면 늦게 온 불러오기 결과는 무시한다", async () => {
  onApi("GET /api/countries", () =>
    jsonResponse({
      origin: korea,
      destinations: [japan, { code: "TH", code3: "THA", name: "태국" }],
    })
  );
  const details = deferMedicationDetails();
  const [restore] = await renderWithRecent(firstHistory);

  fireEvent.click(restore);
  await details.requested(tylenol.medicationId);
  fireEvent.change(screen.getByRole("combobox", { name: "도착 국가" }), {
    target: { value: "TH" },
  });

  await details.respond(tylenol.medicationId, jsonResponse(tylenol));

  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(addedMedicationNames()).toEqual([]);
  expect(
    (screen.getByRole("combobox", { name: "도착 국가" }) as HTMLSelectElement)
      .value
  ).toBe("TH");
});

test("앞쪽 약을 찾을 수 없어도 남은 약에 당시 수량을 맞게 채운다", async () => {
  onApi("GET /api/assessments/history", () =>
    jsonResponse({
      histories: [historySummary(firstHistoryId)],
      nextCursor: null,
    })
  );
  onApi("GET /api/assessments/history/:historyId", ({ params }) =>
    jsonResponse(
      historyDetail(params.historyId, [
        { medicationId: tylenol.medicationId, quantity: 20, unit: "tablet" },
        { medicationId: ezn6.medicationId, quantity: 3, unit: "capsule" },
      ])
    )
  );
  onApi("GET /api/medications/:medicationId", ({ params }) =>
    params.medicationId === ezn6.medicationId
      ? jsonResponse(ezn6)
      : jsonResponse({ code: "MEDICATION_NOT_FOUND" }, 404)
  );
  renderApp();

  fireEvent.click(
    await within(recentHistory()).findByRole("button", { name: /최근 검색 1/ })
  );

  const quantity = (await screen.findByRole("spinbutton", {
    name: `${ezn6.productName} 수량`,
  })) as HTMLInputElement;
  expect(quantity.value).toBe("3");
  expect(addedMedicationNames()).toEqual([ezn6.productName]);
});
