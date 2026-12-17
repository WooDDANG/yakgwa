import { useState } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { expect, test } from "vitest";
import { DemoProvider } from "../model/DemoProvider";
import { useDemo } from "../model/useDemo";
import { fakeMedications, installFakeApi } from "../test/fakeApi";
import { assessmentResult, historyDetail } from "../../test/assessmentFixtures";
import { jsonResponse, onApi, requestsTo } from "../../test/apiMock";

function ResultRequestScreen() {
  const {
    sessionChecked,
    profileEmail,
    trip,
    setTrip,
    result,
    histories,
    submitLookup,
    openPass,
    signIn,
    logout,
  } = useDemo();
  const [completion, setCompletion] = useState("");
  const [accountAction, setAccountAction] = useState("");
  async function showResult(request: () => Promise<boolean | string>) {
    setCompletion("결과 요청 중");
    setCompletion((await request()) ? "결과 열기 성공" : "결과 열기 취소");
  }
  return (
    <>
      <p>{sessionChecked ? profileEmail || "비회원" : "세션 확인 중"}</p>
      <p>{result ? `열린 결과: ${result.id}` : "결과 없음"}</p>
      <p>{histories.length}개의 기록</p>
      <p>
        입력: {trip.destination} / {trip.items[0]?.quantity ?? ""}
      </p>
      <p>{completion}</p>
      <p>{accountAction}</p>
      <button
        onClick={() =>
          setTrip({
            ...trip,
            mode: "detailed",
            origin: "KR",
            destination: "JP",
            items: [
              {
                medicationId: fakeMedications[0].medicationId,
                quantity: "17",
                unit: "tablet",
              },
            ],
          })
        }
      >
        조회 입력 준비
      </button>
      <button onClick={() => void showResult(submitLookup)}>판정 요청</button>
      <button
        disabled={!histories.length}
        onClick={() => void showResult(() => openPass(histories[0]!))}
      >
        기록 열기
      </button>
      <button
        onClick={async () =>
          setAccountAction((await logout()) ? "로그아웃 완료" : "로그아웃 실패")
        }
      >
        로그아웃
      </button>
      <button
        onClick={async () =>
          setAccountAction(
            (await signIn("new@example.com", "demo-pass-1"))
              ? "로그인 실패"
              : "새 계정 로그인 완료"
          )
        }
      >
        새 계정 로그인
      </button>
    </>
  );
}

async function openScreen() {
  installFakeApi();
  onApi("GET /api/auth/me", () =>
    jsonResponse({ name: "이전계정", email: "old@example.com" })
  );
  onApi("POST /api/auth/login", () =>
    jsonResponse({ name: "새계정", email: "new@example.com" })
  );
  render(
    <DemoProvider>
      <ResultRequestScreen />
    </DemoProvider>
  );
  await screen.findByText("6개의 기록");
  fireEvent.click(screen.getByRole("button", { name: "조회 입력 준비" }));
}

function deferredResponse() {
  let respond!: (value: Response) => void;
  const response = new Promise<Response>((resolve) => {
    respond = resolve;
  });
  return { response, respond };
}

for (const request of ["판정", "기록"] as const) {
  test.each(["로그아웃", "새 계정 로그인"] as const)(
    `${request} 대기 중 %s하면 이전 응답을 버리고 기록을 다시 불러오지 않는다`,
    async (action) => {
      await openScreen();
      const pending = deferredResponse();
      const route =
        request === "판정"
          ? "POST /api/assessments"
          : "GET /api/assessments/history/:historyId";
      let historyId = "old-result";
      onApi(route, ({ params }) => {
        historyId = params.historyId ?? historyId;
        return pending.response;
      });
      fireEvent.click(
        screen.getByRole("button", {
          name: request === "판정" ? "판정 요청" : "기록 열기",
        })
      );
      await waitFor(() => expect(requestsTo(route)).toHaveLength(1));
      fireEvent.click(screen.getByRole("button", { name: action }));
      await screen.findByText(
        action === "로그아웃" ? "로그아웃 완료" : "새 계정 로그인 완료"
      );
      const historyRequests = requestsTo("GET /api/assessments/history").length;
      await act(async () =>
        pending.respond(
          jsonResponse(
            request === "판정"
              ? assessmentResult({ historyId })
              : historyDetail(historyId, [])
          )
        )
      );
      await screen.findByText("결과 열기 취소");
      expect(screen.getByText("결과 없음")).toBeTruthy();
      expect(requestsTo("GET /api/assessments/history")).toHaveLength(
        historyRequests
      );
      if (action === "새 계정 로그인") {
        expect(screen.getByText("new@example.com")).toBeTruthy();
        expect(screen.getByText("입력: JP / 17")).toBeTruthy();
      } else {
        expect(screen.getByText("비회원")).toBeTruthy();
        expect(screen.getByText("0개의 기록")).toBeTruthy();
      }
    }
  );
}

test("기록 상세 뒤 약품 정보 응답을 기다리는 동안 로그아웃해도 이전 결과를 복원하지 않는다", async () => {
  await openScreen();
  const medicationId = crypto.randomUUID();
  const pending = deferredResponse();
  onApi("GET /api/assessments/history/:historyId", ({ params }) =>
    jsonResponse(historyDetail(params.historyId, [{ medicationId }]))
  );
  onApi("GET /api/medications/:medicationId", () => pending.response);
  fireEvent.click(screen.getByRole("button", { name: "기록 열기" }));
  await waitFor(() =>
    expect(requestsTo("GET /api/medications/:medicationId")).toHaveLength(1)
  );
  fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
  await screen.findByText("로그아웃 완료");
  await act(async () =>
    pending.respond(jsonResponse({ ...fakeMedications[0], medicationId }))
  );
  await screen.findByText("결과 열기 취소");
  expect(screen.getByText("결과 없음")).toBeTruthy();
  expect(screen.getByText("0개의 기록")).toBeTruthy();
});
