import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { jsonResponse, onApi, requestsTo } from "../test/apiMock";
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
    screen.getByRole("combobox", { name: "도착 국가" }).textContent
  ).toContain("일본");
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
    await screen.findByRole("button", { name: `${tylenol.productName} 추가` })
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
