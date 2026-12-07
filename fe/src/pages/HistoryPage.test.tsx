import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { jsonResponse, onApi, requestsTo } from "../test/apiMock";
import {
  assessmentResult,
  ezn6,
  historyDetail,
  historySummary,
} from "../test/assessmentFixtures";
import { renderApp, tylenol } from "../test/render";

const firstHistoryId = "11111111-1111-4111-8111-111111111111";
const secondHistoryId = "22222222-2222-4222-8222-222222222222";

test("기록 화면은 기록 카드를 최신순으로 보여 주고, 더 보기로 다음 기록을 이어 불러온다", async () => {
  onApi("GET /api/assessments/history", ({ url }) =>
    url.searchParams.get("cursor") === "page-2"
      ? jsonResponse({
          histories: [
            historySummary(secondHistoryId, {
              assessedAt: "2026-12-05T03:00:00.000Z",
              policyVersion: "2026.11.30",
              medicationCount: 1,
              items: [historySummary(secondHistoryId).items[0]],
            }),
          ],
          nextCursor: null,
        })
      : jsonResponse({
          histories: [historySummary(firstHistoryId)],
          nextCursor: "page-2",
        })
  );
  renderApp("/history");

  const first = await screen.findByRole("article", { name: /일본 조회 기록/ });
  expect(first.textContent).toContain("정책 버전 2026.12.04");
  expect(first.querySelector("time")?.getAttribute("datetime")).toBe(
    "2026-12-06T03:00:00.000Z"
  );
  expect(first.textContent).toContain(tylenol.productName);
  expect(within(first).getByText("사전 승인·서류 필요")).toBeTruthy();
  expect(within(first).getByText("판단 보류")).toBeTruthy();
  expect(
    within(first).getByRole("img", { name: "제품 사진 없음" })
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "더 보기" }));

  await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(2));
  const [, second] = screen.getAllByRole("article");
  expect(second.textContent).toContain("정책 버전 2026.11.30");
  expect(
    requestsTo("GET /api/assessments/history")
      .map(({ url }) => url.searchParams.get("cursor"))
      .filter(Boolean)
  ).toEqual(["page-2"]);
  expect(screen.queryByRole("button", { name: "더 보기" })).toBeNull();
});

test("조회 기록이 없으면 빈 목록을 안내한다", async () => {
  renderApp("/history");

  expect(await screen.findByText("아직 조회 기록이 없어요.")).toBeTruthy();
});

test("기록 상세보기는 당시 판정 스냅샷을 결과 화면과 같은 형태로 보여 준다", async () => {
  onApi("GET /api/assessments/history", () =>
    jsonResponse({
      histories: [historySummary(firstHistoryId)],
      nextCursor: null,
    })
  );
  onApi("GET /api/assessments/history/:historyId", ({ params }) =>
    jsonResponse(assessmentResult({ historyId: params.historyId }))
  );
  renderApp("/history");

  fireEvent.click(
    within(
      await screen.findByRole("article", { name: /일본 조회 기록/ })
    ).getByRole("button", { name: "상세보기" })
  );

  const report = await screen.findByRole("region", {
    name: "일본 입국 판정 결과",
  });
  expect(
    requestsTo("GET /api/assessments/history/:historyId")[0].params.historyId
  ).toBe(firstHistoryId);
  expect(report.textContent).toContain(
    "조회 당시의 판정 스냅샷이에요. 정책 버전 2026.12.04 기준이에요."
  );
  expect(
    within(report).getByRole("heading", { name: tylenol.productName })
  ).toBeTruthy();
  expect(
    within(report).getByRole("heading", { name: ezn6.productName })
  ).toBeTruthy();
});

async function openSnapshotBanner(snapshot: Record<string, unknown>) {
  onApi("GET /api/assessments/history", () =>
    jsonResponse({
      histories: [historySummary(firstHistoryId)],
      nextCursor: null,
    })
  );
  onApi("GET /api/assessments/history/:historyId", () =>
    jsonResponse(snapshot)
  );
  renderApp("/history");
  fireEvent.click(
    within(
      await screen.findByRole("article", { name: /일본 조회 기록/ })
    ).getByRole("button", { name: "상세보기" })
  );
  const report = await screen.findByRole("region", {
    name: "일본 입국 판정 결과",
  });
  return within(report).getByRole("region", { name: "적용 범위와 판정 한계" });
}

test("기록 상세보기는 저장된 적용 범위와 판정 한계를 배너로 보여 준다", async () => {
  const banner = await openSnapshotBanner(historyDetail(firstHistoryId, []));

  expect(banner.textContent).toContain(
    "이 판정이 다루는 범위: 본인이 쓸 약 · 본인이 직접 휴대 · 일본 입국 시점"
  );
  fireEvent.click(
    within(banner).getByRole("button", { name: /의약품: 일부 검토/ })
  );
  expect(banner.textContent).toContain("의약품 규정은 일부만 검토했습니다.");
  expect(banner.textContent).not.toContain("함께 저장하지 않았어요");
});

test("적용 범위·coverage가 생기기 전에 저장된 기록은 배너에서 없다고 안내한다", async () => {
  const banner = await openSnapshotBanner(
    historyDetail(firstHistoryId, [], { coverage: undefined, scope: undefined })
  );

  expect(banner.textContent).not.toContain("이 판정이 다루는 범위");
  expect(
    within(banner).queryByRole("list", { name: "영역별 판정 한계" })
  ).toBeNull();
  expect(banner.textContent).toContain(
    "이 기록을 저장할 때는 적용 범위나 판정 한계를 함께 저장하지 않았어요."
  );
});

test("coverage만 저장된 기록은 판정 한계 칩만 보여 준다", async () => {
  const banner = await openSnapshotBanner(
    historyDetail(firstHistoryId, [], { scope: undefined })
  );

  expect(banner.textContent).not.toContain("이 판정이 다루는 범위");
  expect(
    within(banner).getByRole("list", { name: "영역별 판정 한계" })
  ).toBeTruthy();
  expect(banner.textContent).toContain("함께 저장하지 않았어요");
});

test("없는 기록의 상세보기는 찾을 수 없다고 안내한다", async () => {
  onApi("GET /api/assessments/history", () =>
    jsonResponse({
      histories: [historySummary(firstHistoryId)],
      nextCursor: null,
    })
  );
  onApi("GET /api/assessments/history/:historyId", () =>
    jsonResponse({ code: "HISTORY_NOT_FOUND" }, 404)
  );
  renderApp("/history");

  fireEvent.click(
    within(
      await screen.findByRole("article", { name: /일본 조회 기록/ })
    ).getByRole("button", { name: "상세보기" })
  );

  expect(
    await screen.findByText(
      "이 조회 기록을 찾을 수 없어요. 이미 삭제되었을 수 있어요."
    )
  ).toBeTruthy();
});

test("재조회는 당시 목적지·약·수량으로 다시 판정해 새 결과를 보여 준다", async () => {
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
        { medicationId: ezn6.medicationId },
      ])
    )
  );
  onApi("POST /api/assessments", () =>
    jsonResponse(
      assessmentResult({
        historyId: secondHistoryId,
        policyVersion: "2026.12.06",
      })
    )
  );
  renderApp("/history");

  fireEvent.click(
    within(
      await screen.findByRole("article", { name: /일본 조회 기록/ })
    ).getByRole("button", { name: "재조회" })
  );

  const report = await screen.findByRole("region", {
    name: "일본 입국 판정 결과",
  });
  expect(requestsTo("POST /api/assessments")[0].body).toEqual({
    destination: "JP",
    medications: [
      { medicationId: tylenol.medicationId, quantity: 20, unit: "tablet" },
      { medicationId: ezn6.medicationId },
    ],
  });
  expect(
    requestsTo("GET /api/assessments/history/:historyId")[0].params.historyId
  ).toBe(firstHistoryId);
  expect(report.textContent).toContain("정책 버전 2026.12.06");
  expect(report.textContent).not.toContain("스냅샷");
});

test("재조회할 기록을 불러오지 못하면 판정을 요청하지 않고 안내한다", async () => {
  onApi("GET /api/assessments/history", () =>
    jsonResponse({
      histories: [historySummary(firstHistoryId)],
      nextCursor: null,
    })
  );
  onApi("GET /api/assessments/history/:historyId", () =>
    jsonResponse({ code: "HISTORY_NOT_FOUND" }, 404)
  );
  renderApp("/history");

  fireEvent.click(
    within(
      await screen.findByRole("article", { name: /일본 조회 기록/ })
    ).getByRole("button", { name: "재조회" })
  );

  expect(
    await screen.findByText(
      "이 조회 기록을 찾을 수 없어요. 이미 삭제되었을 수 있어요."
    )
  ).toBeTruthy();
  expect(requestsTo("POST /api/assessments")).toHaveLength(0);
  // 사라진 기록이 남지 않도록 서버의 최신 목록으로 맞춘다.
  await waitFor(() =>
    expect(requestsTo("GET /api/assessments/history")).toHaveLength(2)
  );
});

test("기록을 불러오는 동안 재조회를 다시 눌러도 판정은 한 번만 요청한다", async () => {
  onApi("GET /api/assessments/history", () =>
    jsonResponse({
      histories: [historySummary(firstHistoryId)],
      nextCursor: null,
    })
  );
  onApi("GET /api/assessments/history/:historyId", ({ params }) =>
    jsonResponse(
      historyDetail(params.historyId, [{ medicationId: tylenol.medicationId }])
    )
  );
  onApi("POST /api/assessments", () =>
    jsonResponse(assessmentResult({ historyId: secondHistoryId }))
  );
  renderApp("/history");

  const reassess = within(
    await screen.findByRole("article", { name: /일본 조회 기록/ })
  ).getByRole("button", { name: "재조회" });
  fireEvent.click(reassess);
  fireEvent.click(reassess);

  await screen.findByRole("region", { name: "일본 입국 판정 결과" });
  expect(requestsTo("GET /api/assessments/history/:historyId")).toHaveLength(1);
  expect(requestsTo("POST /api/assessments")).toHaveLength(1);
});

const snapshotInput = [
  { medicationId: tylenol.medicationId, quantity: 20, unit: "tablet" },
  { medicationId: ezn6.medicationId },
];

function serveHistoryWithDetail() {
  onApi("GET /api/assessments/history", () =>
    jsonResponse({
      histories: [historySummary(firstHistoryId)],
      nextCursor: null,
    })
  );
  onApi("GET /api/assessments/history/:historyId", ({ params }) =>
    jsonResponse(historyDetail(params.historyId, snapshotInput))
  );
}

async function openSnapshot() {
  serveHistoryWithDetail();
  renderApp("/history");
  fireEvent.click(
    within(
      await screen.findByRole("article", { name: /일본 조회 기록/ })
    ).getByRole("button", { name: "상세보기" })
  );
  return screen.findByRole("region", { name: "일본 입국 판정 결과" });
}

test("스냅샷에서 재조회가 실패하면 스냅샷 화면에서 실패 이유를 안내한다", async () => {
  onApi("POST /api/assessments", () =>
    jsonResponse({ code: "UNSUPPORTED_MEDICATION" }, 400)
  );
  const report = await openSnapshot();

  fireEvent.click(within(report).getByRole("button", { name: "재조회" }));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "판정을 지원하지 않는 의약품이 포함되어 있어요. 목록에서 빼고 다시 조회해 주세요."
  );
  expect(
    screen.getByRole("region", { name: "일본 입국 판정 결과" }).textContent
  ).toContain("조회 당시의 판정 스냅샷이에요.");
});

test("스냅샷에서 재조회할 때 정책 버전을 쓸 수 없으면 스냅샷 화면에서 공통 안내를 보여 준다", async () => {
  onApi("POST /api/assessments", () =>
    jsonResponse({ code: "POLICY_RELEASE_UNAVAILABLE" }, 503)
  );
  const report = await openSnapshot();

  fireEvent.click(within(report).getByRole("button", { name: "재조회" }));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "지금은 의약품 정보를 확인할 수 없어요. 잠시 후 다시 시도해 주세요."
  );
});

test("스냅샷에서 재조회하는 동안 재조회 버튼을 비활성화하고 조회 중임을 보여 준다", async () => {
  let respond: (response: Response) => void = () => {};
  onApi(
    "POST /api/assessments",
    () => new Promise<Response>((resolve) => (respond = resolve))
  );
  const report = await openSnapshot();

  fireEvent.click(within(report).getByRole("button", { name: "재조회" }));

  const pending = await within(report).findByRole("button", {
    name: "조회 중",
  });
  expect((pending as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(pending);
  expect(requestsTo("POST /api/assessments")).toHaveLength(1);
  expect(requestsTo("POST /api/assessments")[0].body).toEqual({
    destination: "JP",
    medications: snapshotInput,
  });

  respond(jsonResponse({ code: "POLICY_RELEASE_UNAVAILABLE" }, 503));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(
    (
      within(report).getByRole("button", {
        name: "재조회",
      }) as HTMLButtonElement
    ).disabled
  ).toBe(false);
});

test("목록에서 재조회가 실패한 뒤 상세보기를 열면 이전 실패 안내를 보여 주지 않는다", async () => {
  onApi("POST /api/assessments", () =>
    jsonResponse({ code: "UNSUPPORTED_MEDICATION" }, 400)
  );
  serveHistoryWithDetail();
  renderApp("/history");
  const card = await screen.findByRole("article", { name: /일본 조회 기록/ });
  fireEvent.click(within(card).getByRole("button", { name: "재조회" }));
  expect(await screen.findByRole("alert")).toBeTruthy();

  fireEvent.click(within(card).getByRole("button", { name: "상세보기" }));

  await screen.findByRole("region", { name: "일본 입국 판정 결과" });
  expect(screen.queryByRole("alert")).toBeNull();
});
