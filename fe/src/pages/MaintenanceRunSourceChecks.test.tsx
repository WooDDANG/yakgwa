import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import type {
  MaintenanceRunDetail,
  SourceCheck,
  SourceFinding,
} from "../features/maintenance/types";
import { jsonResponse, onApi } from "../test/apiMock";
import { renderApp } from "../test/render";

const finding = (change: Partial<SourceFinding> = {}): SourceFinding => ({
  kind: "VALUE_CHANGED",
  kindLabel: "규칙의 기준값이 바뀌었어요",
  meaningChanged: true,
  locator: "line:42",
  previousText: "Up to 1 month supply",
  currentText: "Up to 2 month supply",
  currentTextKo: "최대 2개월분",
  reason: "며칠분 규정의 값이 바뀌었습니다.",
  applyMode: "DATA",
  applyModeLabel: "기존 규칙 유형 그대로 정책 데이터만 고치면 돼요",
  changeId: "D1",
  ...change,
});

const source = (change: Partial<SourceCheck> = {}): SourceCheck => ({
  sourceId: "mhlw-personal-import",
  authority: "일본 후생노동성",
  sourceUrl: "https://www.mhlw.go.jp/example.html",
  status: "changed",
  statusLabel: "원문 본문이 바뀌었어요",
  previousVersion: null,
  currentVersion: null,
  versionLabel: "v3 → v4",
  summary: "처방약 반입 허용 기간이 늘었습니다.",
  findings: [finding()],
  ...change,
});

function run(
  sourceChecks: SourceCheck[],
  change: Partial<MaintenanceRunDetail> = {}
): MaintenanceRunDetail {
  return {
    runId: "run-1",
    status: "DONE",
    result: "NO_CHANGE",
    inputKind: "official_sources",
    target: "backend",
    errorMessage: null,
    startedAt: "2026-12-08T01:00:00.000Z",
    finishedAt: "2026-12-08T01:05:00.000Z",
    eventCount: 0,
    latestStage: null,
    applyModes: [],
    events: [],
    reportText: null,
    proposals: [],
    snapshots: [],
    sourceChecks,
    sourceChecksOverview: sourceChecks.length
      ? "공식 출처 1곳(mhlw-personal-import-ja)을 점검했어요."
      : null,
    revalidates: null,
    ...change,
  };
}

function open(sourceChecks: SourceCheck[]) {
  onApi("GET /api/maintenance-runs/:runId", () =>
    jsonResponse(run(sourceChecks))
  );
  renderApp("/maintenance/run-1");
}

test("출처마다 버전 번호와 요약을 보여 주고, 바뀐 출처는 펼쳐서 이전·현재 문장과 한국어 번역을 보여 준다", async () => {
  open([source()]);

  const card = within(
    await screen.findByLabelText("출처 mhlw-personal-import")
  );
  expect(card.getByText("v3 → v4")).toBeTruthy();
  expect(card.getByText("일본 후생노동성")).toBeTruthy();
  expect(card.getByText("처방약 반입 허용 기간이 늘었습니다.")).toBeTruthy();
  // 바뀐 낱말만 칠한다: 이전 문장은 1, 현재 문장은 2
  expect(card.getByText("1", { selector: "mark" })).toBeTruthy();
  expect(card.getByText("2", { selector: "mark" })).toBeTruthy();
  expect(card.getByLabelText("한국어 번역").textContent).toBe("최대 2개월분");
  expect(card.getByText("AI 판단: 규정의 뜻이 바뀜")).toBeTruthy();
  expect(card.getByText("며칠분 규정의 값이 바뀌었습니다.")).toBeTruthy();
  expect(card.getByText("데이터 수정")).toBeTruthy();
});

test("변경이 없던 출처도 같은 목록에 접힌 한 줄로 보여 준다", async () => {
  open([
    source(),
    source({
      sourceId: "ncd-psychotropics-list",
      authority: "일본 후생노동성 마약단속부",
      status: "unchanged",
      versionLabel: "v2 그대로",
      summary: "목록 PDF가 이전 판과 같습니다.",
      findings: [],
    }),
  ]);

  const quiet = within(
    await screen.findByLabelText("출처 ncd-psychotropics-list")
  );
  expect(quiet.getByText("v2 그대로")).toBeTruthy();
  expect(quiet.getByText("목록 PDF가 이전 판과 같습니다.")).toBeTruthy();
  // 바뀐 구간이 없으니 펼칠 것도 없다
  expect(quiet.queryByRole("list")).toBeNull();
});

test("판단하지 못한 구간은 사람 확인으로, 엔진에 없는 조건은 코드 수정 필요로 구분한다", async () => {
  open([
    source({
      findings: [
        finding({
          kind: "NEEDS_REVIEW",
          meaningChanged: null,
          locator: "line:57",
          previousText: null,
          currentText: "Carry a copy of the prescription.",
          currentTextKo: "처방전 사본을 지니세요.",
          applyMode: "CODE_REQUIRED",
          applyModeLabel: "엔진에 새 규칙 유형(코드)을 더해야 해요",
        }),
        finding({
          kind: "WORDING_ONLY",
          meaningChanged: false,
          locator: "line:12",
          applyMode: null,
          applyModeLabel: null,
          previousText: "See below.",
          currentText: "Please see below.",
          currentTextKo: null,
        }),
      ],
    }),
  ]);

  const card = within(
    await screen.findByLabelText("출처 mhlw-personal-import")
  );
  expect(card.getByText("AI가 판단하지 못함 · 사람 확인")).toBeTruthy();
  expect(card.getByText("코드 수정 필요")).toBeTruthy();
  expect(
    card.getByText("엔진에 새 규칙 유형(코드)을 더해야 해요")
  ).toBeTruthy();
  // 이전 문장이 없는 구간은 "새로 생김"으로 보여 준다
  expect(card.getByText("새로 생김")).toBeTruthy();
  expect(card.getByText("AI 판단: 뜻은 같음")).toBeTruthy();
  // 번역이 없으면 번역 칸을 만들지 않는다
  expect(card.getAllByLabelText("한국어 번역")).toHaveLength(1);
});

test("점검 내역이 없는 실행은 출처 점검 구역을 만들지 않는다", async () => {
  open([]);

  await screen.findByRole("heading", { name: "실행 run-1" });
  expect(screen.queryByLabelText("출처 점검")).toBeNull();
});

test("점검 상태를 모르는 출처도 버전과 상태 문장을 보여 준다", async () => {
  open([
    source({
      sourceId: "broken-source",
      authority: null,
      status: null,
      statusLabel: "이 출처의 점검 내역을 읽지 못했어요",
      versionLabel: "버전을 알 수 없어요",
      summary: null,
      findings: [],
    }),
  ]);

  const card = within(await screen.findByLabelText("출처 broken-source"));
  expect(card.getByText("버전을 알 수 없어요")).toBeTruthy();
  expect(card.getByText("이 출처의 점검 내역을 읽지 못했어요")).toBeTruthy();
  // 기관 이름이 없으면 출처 ID로 대신한다
  expect(card.getAllByText("broken-source")).not.toHaveLength(0);
});

test("접힌 출처는 눌러서 펼칠 수 있다", async () => {
  open([source({ status: "noise_only" })]);

  const card = await screen.findByLabelText("출처 mhlw-personal-import");
  expect(card.hasAttribute("open")).toBe(false);
  fireEvent.click(within(card).getByText("v3 → v4"));
  expect(card.hasAttribute("open")).toBe(true);
});

test("출처 점검 맨 위에 BE가 만든 요약 문장을 그대로 보여 준다", async () => {
  open([source()]);

  const section = within(await screen.findByLabelText("출처 점검"));
  expect(
    section.getByText("공식 출처 1곳(mhlw-personal-import-ja)을 점검했어요.")
  ).toBeTruthy();
});
