import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { jsonResponse, onApi, requestsTo } from "../test/apiMock";
import { historySummary } from "../test/assessmentFixtures";
import { renderApp } from "../test/render";

const firstHistoryId = "11111111-1111-4111-8111-111111111111";
const secondHistoryId = "22222222-2222-4222-8222-222222222222";

/** 서버에 남은 기록을 흉내 내어 삭제가 목록 응답에도 반영되게 한다. */
function serveHistories(initial: string[]) {
  let remaining = [...initial];
  onApi("GET /api/assessments/history", () =>
    jsonResponse({
      histories: remaining.map((historyId, index) =>
        historySummary(historyId, { medicationCount: index + 1 })
      ),
      nextCursor: null,
    })
  );
  return {
    remove(historyId: string) {
      remaining = remaining.filter((id) => id !== historyId);
    },
  };
}

async function cardWithMedicationCount(count: number) {
  const cards = await screen.findAllByRole("article", { name: /조회 기록/ });
  const card = cards.find((item) =>
    item.textContent?.includes(`약 ${count}개`)
  );
  if (!card) throw new Error(`약 ${count}개 기록 카드가 없습니다.`);
  return card;
}

test("기록을 삭제하면 확인을 거친 뒤 기록 화면과 메인 최근 기록에서 사라진다", async () => {
  const server = serveHistories([firstHistoryId, secondHistoryId]);
  onApi("DELETE /api/assessments/history/:historyId", ({ params }) => {
    server.remove(params.historyId);
    return new Response(null, { status: 204 });
  });
  renderApp("/history");

  const card = await cardWithMedicationCount(1);
  fireEvent.click(within(card).getByRole("button", { name: "삭제" }));

  // 확인 전에는 지우지 않는다.
  expect(requestsTo("DELETE /api/assessments/history/:historyId")).toHaveLength(
    0
  );
  fireEvent.click(within(card).getByRole("button", { name: "취소" }));
  fireEvent.click(within(card).getByRole("button", { name: "삭제" }));
  fireEvent.click(within(card).getByRole("button", { name: "삭제 확인" }));

  await waitFor(() =>
    expect(screen.getAllByRole("article", { name: /조회 기록/ })).toHaveLength(
      1
    )
  );
  expect(
    requestsTo("DELETE /api/assessments/history/:historyId").map(
      ({ params }) => params.historyId
    )
  ).toEqual([firstHistoryId]);
  expect(screen.getByRole("article").textContent).toContain("약 2개");

  fireEvent.click(screen.getByRole("link", { name: "조회" }));
  const recent = screen.getByRole("complementary", { name: "최근 검색 기록" });
  expect(
    await within(recent).findByRole("button", {
      name: "최근 검색 1: 일본, 약 1개 불러오기",
    })
  ).toBeTruthy();
  expect(within(recent).getAllByRole("button")).toHaveLength(1);
});

test("이미 없는 기록을 삭제하면 안내하고 목록을 다시 불러온다", async () => {
  const server = serveHistories([firstHistoryId, secondHistoryId]);
  onApi("DELETE /api/assessments/history/:historyId", ({ params }) => {
    // 다른 탭에서 이미 지운 기록
    server.remove(params.historyId);
    return jsonResponse({ code: "HISTORY_NOT_FOUND" }, 404);
  });
  renderApp("/history");

  const card = await cardWithMedicationCount(1);
  fireEvent.click(within(card).getByRole("button", { name: "삭제" }));
  fireEvent.click(within(card).getByRole("button", { name: "삭제 확인" }));

  expect(
    await screen.findByText("이미 삭제된 기록이에요. 목록을 새로 불러왔어요.")
  ).toBeTruthy();
  await waitFor(() =>
    expect(screen.getAllByRole("article", { name: /조회 기록/ })).toHaveLength(
      1
    )
  );
  expect(requestsTo("GET /api/assessments/history")).toHaveLength(2);
});

test("불러온 기록을 모두 지워도 남은 기록이 있으면 더 보기로 이어서 볼 수 있다", async () => {
  onApi("GET /api/assessments/history", ({ url }) =>
    url.searchParams.get("cursor") === "page-2"
      ? jsonResponse({
          histories: [historySummary(secondHistoryId, { medicationCount: 2 })],
          nextCursor: null,
        })
      : jsonResponse({
          histories: [historySummary(firstHistoryId, { medicationCount: 1 })],
          nextCursor: "page-2",
        })
  );
  onApi(
    "DELETE /api/assessments/history/:historyId",
    () => new Response(null, { status: 204 })
  );
  renderApp("/history");

  const card = await cardWithMedicationCount(1);
  fireEvent.click(within(card).getByRole("button", { name: "삭제" }));
  fireEvent.click(within(card).getByRole("button", { name: "삭제 확인" }));

  await waitFor(() =>
    expect(
      screen.queryAllByRole("article", { name: /조회 기록/ })
    ).toHaveLength(0)
  );
  expect(screen.queryByText("아직 조회 기록이 없어요.")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "더 보기" }));

  expect(await cardWithMedicationCount(2)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "더 보기" })).toBeNull();
});

test("불러온 기록을 모두 지웠고 남은 기록도 없으면 빈 목록을 안내한다", async () => {
  serveHistories([firstHistoryId]);
  onApi(
    "DELETE /api/assessments/history/:historyId",
    () => new Response(null, { status: 204 })
  );
  renderApp("/history");

  const card = await cardWithMedicationCount(1);
  fireEvent.click(within(card).getByRole("button", { name: "삭제" }));
  fireEvent.click(within(card).getByRole("button", { name: "삭제 확인" }));

  expect(await screen.findByText("아직 조회 기록이 없어요.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "더 보기" })).toBeNull();
});
