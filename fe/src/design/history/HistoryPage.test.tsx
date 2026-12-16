import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { StrictMode } from "react";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router";
import { expect, test } from "vitest";
import { historyDetail, historySummary } from "../../test/assessmentFixtures";
import { jsonResponse, onApi, requestsTo } from "../../test/apiMock";
import { DemoProvider } from "../model/DemoProvider";
import { useDemo } from "../model/useDemo";
import { fakeMedications, installFakeApi } from "../test/fakeApi";
import HistoryCounts from "./HistoryCounts";
import HistoryPage from "./HistoryPage";

const historyId = "00000000-0000-4000-8000-000000000200";

function SavedResult() {
  const { result, histories } = useDemo();
  return (
    <output data-testid="saved-result">
      {JSON.stringify({ result, count: histories.length })}
    </output>
  );
}

function HistoryExample() {
  const { sessionChecked, result } = useDemo();
  const { pathname } = useLocation();
  if (!sessionChecked) return <p>로그인 상태를 확인하고 있어요.</p>;
  return (
    <>
      <span data-testid="location">{pathname}</span>
      <span data-testid="loaded-result">{result?.id}</span>
      <Link to="/guide">안내로 이동</Link>
      <Routes>
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/results" element={<SavedResult />} />
        <Route path="/lookup" element={<p>새 조회 화면</p>} />
        <Route path="/guide" element={<p>안내 화면</p>} />
      </Routes>
    </>
  );
}

function installMemberApi() {
  installFakeApi();
  onApi("GET /api/auth/me", () =>
    jsonResponse({
      id: "member-1",
      name: "김여행",
      email: "traveler@yakgwa.kr",
    })
  );
}

function renderHistory() {
  render(
    <StrictMode>
      <MemoryRouter initialEntries={["/history"]}>
        <DemoProvider>
          <HistoryExample />
        </DemoProvider>
      </MemoryRouter>
    </StrictMode>
  );
}

function deferResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((resolveResponse) => {
    resolve = resolveResponse;
  });
  return { promise, resolve };
}

async function firstRecord() {
  return within(
    await screen.findByRole("region", { name: "조회 기록 목록" })
  ).getAllByRole("article")[0];
}

test("서버 기록의 약 목록을 표시하고 상세 스냅샷을 열며 새 판정을 요청하지 않는다", async () => {
  installMemberApi();
  renderHistory();
  const first = within(await firstRecord());
  expect(screen.getAllByRole("article")).toHaveLength(6);
  expect(screen.queryByRole("button", { name: /삭제/ })).toBeNull();
  expect(first.getByText("KOR")).toBeTruthy();
  expect(first.getByText("JPN")).toBeTruthy();
  for (const medication of fakeMedications.slice(0, 2)) {
    expect(first.getByText(medication.productName)).toBeTruthy();
  }
  expect(first.getByText("총 2종")).toBeTruthy();
  fireEvent.click(first.getByRole("button", { name: /결과 다시 보기/ }));

  const saved = JSON.parse(
    (await screen.findByTestId("saved-result")).textContent ?? "{}"
  );
  expect(saved.count).toBe(6);
  expect(saved.result.id).toBe(historyId);
  expect(saved.result.trip.origin).toBe("KR");
  expect(saved.result.trip.destination).toBe("JP");
  expect(saved.result.trip.items).toEqual(
    fakeMedications.slice(0, 2).map(({ medicationId }) => ({
      medicationId,
      quantity: "",
    }))
  );
  expect(
    saved.result.medications.map(({ name }: { name: string }) => name)
  ).toEqual(fakeMedications.slice(0, 2).map(({ productName }) => productName));
  expect(requestsTo("GET /api/assessments/history/:historyId")).toHaveLength(1);
  expect(requestsTo("POST /api/assessments")).toHaveLength(0);
});

test("목록을 기다리는 동안 빈 기록 안내 대신 로딩 상태를 표시한다", async () => {
  installMemberApi();
  const response = deferResponse();
  onApi("GET /api/assessments/history", () => response.promise);
  renderHistory();
  expect(
    await screen.findByText("조회 기록을 불러오는 중이에요.")
  ).toBeTruthy();
  expect(screen.queryByText("아직 보관된 티켓이 없어요")).toBeNull();

  await act(async () => {
    response.resolve(jsonResponse({ histories: [historySummary(historyId)] }));
  });
  expect(await firstRecord()).toBeTruthy();
  expect(screen.queryByText("조회 기록을 불러오는 중이에요.")).toBeNull();
});

test("기록 상세 응답이 올 때까지 현재 화면에 머물고 성공한 뒤 이동한다", async () => {
  installMemberApi();
  const response = deferResponse();
  onApi("GET /api/assessments/history/:historyId", () => response.promise);
  renderHistory();
  fireEvent.click(
    within(await firstRecord()).getByRole("button", { name: /결과 다시 보기/ })
  );
  expect(requestsTo("GET /api/assessments/history/:historyId")).toHaveLength(1);
  expect(screen.getByTestId("location").textContent).toBe("/history");
  expect(screen.queryByTestId("saved-result")).toBeNull();

  await act(async () => {
    response.resolve(jsonResponse(historyDetail(historyId, [])));
  });
  expect(await screen.findByTestId("saved-result")).toBeTruthy();
  expect(screen.getByTestId("location").textContent).toBe("/results");
});

test("상세 응답을 기다리다 다른 화면으로 이동하면 늦은 응답이 경로를 바꾸지 않는다", async () => {
  installMemberApi();
  const response = deferResponse();
  onApi("GET /api/assessments/history/:historyId", () => response.promise);
  renderHistory();
  fireEvent.click(
    within(await firstRecord()).getByRole("button", { name: /결과 다시 보기/ })
  );
  expect(requestsTo("GET /api/assessments/history/:historyId")).toHaveLength(1);
  fireEvent.click(screen.getByRole("link", { name: "안내로 이동" }));
  expect(screen.getByTestId("location").textContent).toBe("/guide");

  await act(async () => {
    response.resolve(jsonResponse(historyDetail(historyId, [])));
  });
  await waitFor(() => {
    expect(screen.getByTestId("loaded-result").textContent).toBe(historyId);
  });
  expect(screen.getByTestId("location").textContent).toBe("/guide");
  expect(screen.getByText("안내 화면")).toBeTruthy();
  expect(screen.queryByTestId("saved-result")).toBeNull();
});

test.each([404, 500])(
  "기록 상세가 %s로 실패하면 오류를 안내하고 현재 목록에 머문다",
  async (status) => {
    installMemberApi();
    onApi("GET /api/assessments/history/:historyId", () =>
      jsonResponse({ code: status === 404 ? "NOT_FOUND" : "INTERNAL" }, status)
    );
    renderHistory();
    fireEvent.click(
      within(await firstRecord()).getByRole("button", {
        name: /결과 다시 보기/,
      })
    );
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByTestId("location").textContent).toBe("/history");
    expect(screen.getAllByRole("article")).toHaveLength(6);
    expect(screen.queryByTestId("saved-result")).toBeNull();
  }
);

test("기록의 성분 주의 개수에는 승인 필요와 판단 보류를 함께 집계한다", () => {
  const medications = fakeMedications.map((medication) => ({
    id: medication.medicationId,
    name: medication.productName,
    ingredient: "",
    unit: "",
    status: medication.outcome[0],
    displayLabel: medication.outcome[1],
    reason: "",
    nextAction: "",
    evidence: [],
  }));
  render(<HistoryCounts medications={medications} />);
  const counts = within(
    screen.getByRole("list", { name: "판정 상태별 약품 수" })
  ).getAllByRole("listitem");
  expect(counts.map((item) => item.textContent)).toEqual([
    "반입 불가1개",
    "성분 주의2개",
    "반입 가능1개",
  ]);
});
