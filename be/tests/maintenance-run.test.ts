import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import {
  maintenanceInputKinds,
  maintenanceStages,
  maintenanceStatuses,
  maintenanceTargets,
} from "../src/entity/maintenance-run.js";
import { createHarnessRuns } from "../src/clients/maintenance-harness.js";
import { createMaintenanceRuns } from "../src/services/maintenance-run.js";
import { maintenanceFixture } from "./support/maintenance.js";
import { createTestApp, testInternalToken } from "./support/test-app.js";

const events = [
  { at: "2026-12-08T01:00:00Z", stage: "CHECKING_SOURCES", message_ko: "수집" },
  { at: "2026-12-08T01:01:00Z", stage: "BASELINE", message_ko: "기준 검증" },
];
const done = {
  status: "DONE",
  result: "NO_CHANGE",
  approvable: false,
  finished_at: "2026-12-08T01:05:00Z",
  events,
} as const;

async function notifyingApp(sync: Parameters<typeof createTestApp>[0]) {
  const server = createTestApp(sync).listen(0, "127.0.0.1");
  onTestFinished(() => {
    server.close();
  });
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return (body: unknown, token: string | null = testInternalToken) =>
    fetch(`${base}/internal/maintenance-runs/notifications`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token && { "x-internal-token": token }),
      },
      body: JSON.stringify(body),
    });
}

test("실행을 시작하면 run_id·기준 릴리스·기준 커밋·입력을 AI에 보내고 실행 중으로 저장한다", async () => {
  const { harness, runs, baseline, store } = await maintenanceFixture();
  const started = await runs.start();
  expect(started.ok).toBe(true);
  const [request] = harness.requests;
  expect(request).toMatchObject({
    method: "POST",
    url: "/runs",
    body: {
      input: { kind: "official_sources" },
      purpose: "operation",
      target: "backend",
      base_release: baseline.id,
      base_commit: baseline.policyCommitSha,
    },
  });
  const id = (request!.body as { run_id: string }).run_id;
  expect(store.states.get(id)).toMatchObject({
    status: "RUNNING",
    inputKind: "official_sources",
    target: "backend",
  });
  expect(store.lockHolder()).toBe(id);
});

test("보관본 재생 사례로 시작하면 replay_case를 실은 시연 요청으로 보낸다", async () => {
  const { harness, runs } = await maintenanceFixture();
  const started = await runs.start({
    input: { kind: "official_sources", replayCase: "mhlw-other-1-month" },
  });
  expect(started.ok).toBe(true);
  const [request] = harness.requests;
  expect(request!.body).toMatchObject({
    input: { kind: "official_sources", replay_case: "mhlw-other-1-month" },
    purpose: "demo",
    target: "backend",
  });
});

test("실행이 진행 중이면 다른 실행을 시작하지 않고 AI도 부르지 않는다", async () => {
  const { harness, runs } = await maintenanceFixture();
  await runs.start();
  const second = await runs.start();
  expect(second).toMatchObject({
    ok: false,
    failure: "maintenance_in_progress",
  });
  expect(harness.requests).toHaveLength(1);
});

test("동시에 시작해도 한 건만 AI에 요청한다", async () => {
  const { harness, runs } = await maintenanceFixture();
  const results = await Promise.all([runs.start(), runs.start()]);
  expect(results.filter((result) => result.ok)).toHaveLength(1);
  expect(
    harness.requests.filter(({ method }) => method === "POST")
  ).toHaveLength(1);
});

test.each([
  [409, { detail: "다른 실행이 진행 중이다" }, "maintenance_conflict"],
  [
    422,
    { detail: "요청이 계약에 맞지 않는다", errors: ["input/kind: 틀렸다"] },
    "maintenance_rejected",
  ],
])(
  "AI가 %i로 거절하면 실행 오류로 남기고 잠금을 풀며 이유를 돌려준다",
  async (status, body, failure) => {
    const { harness, runs, store } = await maintenanceFixture();
    harness.failNextStart(status, body);
    const result = await runs.start();
    expect(result).toMatchObject({ ok: false, failure });
    expect(!result.ok && result.detail?.reason).toContain(body.detail);
    const [saved] = [...store.states.values()];
    expect(saved).toMatchObject({ status: "ERROR" });
    expect(saved!.errorMessage).toContain(body.detail);
    expect(store.lockHolder()).toBeNull();
    expect((await runs.start()).ok).toBe(true);
  }
);

test("AI에 연결하지 못해 수락 여부를 모르면 잠금을 유지하고, 조회로 따라잡아 닫는다", async () => {
  const { harness, store, baseline } = await maintenanceFixture();
  harness.stop();
  const clock = new Date();
  const runs = createMaintenanceRuns({
    repository: store.repository,
    harness: createHarnessRuns(harness.url, "harness-token"),
    latestRelease: async () => baseline,
    now: () => clock,
  });
  expect(await runs.start()).toMatchObject({
    ok: false,
    failure: "maintenance_harness_unavailable",
  });
  const id = [...store.states.keys()][0]!;
  expect(store.lockHolder()).toBe(id);
  expect((await runs.start()).ok).toBe(false);
});

test("AI가 시작 요청에 답하지 못했어도 실행을 받았다면 그 실행을 이어 간다", async () => {
  const { harness, store, baseline } = await maintenanceFixture();
  const runs = createMaintenanceRuns({
    repository: store.repository,
    harness: createHarnessRuns(harness.url, "harness-token"),
    latestRelease: async () => baseline,
    newId: () => "run-adopt",
  });
  harness.failNextStart(500, { detail: "응답 전에 끊김" });
  harness.runs.set("run-adopt", {
    run_id: "run-adopt",
    status: "RUNNING",
    result: null,
    approvable: null,
    error: null,
    finished_at: null,
    events: [],
    input_kind: "official_sources",
    target: "backend",
  });
  expect(await runs.start()).toMatchObject({
    ok: true,
    value: { id: "run-adopt", status: "RUNNING" },
  });
  expect(store.lockHolder()).toBe("run-adopt");
});

test("시작 직후 AI가 모른다고 해도 실행을 닫지 않고, 시간이 지난 뒤에야 닫는다", async () => {
  const { harness, store, baseline } = await maintenanceFixture();
  let clock = new Date();
  const runs = createMaintenanceRuns({
    repository: store.repository,
    harness: createHarnessRuns(harness.url, "harness-token"),
    latestRelease: async () => baseline,
    now: () => clock,
  });
  await runs.start();
  const id = [...store.states.keys()][0]!;
  harness.runs.clear();
  expect(await runs.sync(id)).toMatchObject({
    ok: true,
    value: { status: "RUNNING" },
  });
  expect(store.lockHolder()).toBe(id);
  clock = new Date(clock.getTime() + 61_000);
  expect(await runs.sync(id)).toMatchObject({
    ok: true,
    value: { status: "ERROR" },
  });
  expect(store.lockHolder()).toBeNull();
});

test("활성 정책 버전이 없으면 시작하지 않는다", async () => {
  const { harness, store } = await maintenanceFixture();
  const runs = createMaintenanceRuns({
    repository: store.repository,
    harness: createHarnessRuns(harness.url, "harness-token"),
    latestRelease: async () => null,
  });
  expect(await runs.start()).toMatchObject({
    ok: false,
    failure: "policy_release_unavailable",
  });
  expect(harness.requests).toHaveLength(0);
});

test("알림은 토큰이 맞을 때만 받는다", async () => {
  const { runs } = await maintenanceFixture();
  const notify = await notifyingApp({ maintenanceRuns: runs });
  const body = { run_id: "run-1" };
  expect((await notify(body, null)).status).toBe(401);
  expect((await notify(body, "wrong")).status).toBe(401);
});

test("알림을 받으면 AI에서 전체를 다시 읽어 상태·결과·이벤트를 저장하고 잠금을 푼다", async () => {
  const { harness, runs, store } = await maintenanceFixture();
  const notify = await notifyingApp({ maintenanceRuns: runs });
  await runs.start();
  const id = [...store.states.keys()][0]!;
  harness.artifacts.set(id, { report: "# 변경 없음" });
  harness.update(id, done);

  // 알림 본문의 status는 신호일 뿐이라, 거짓이어도 AI에서 읽은 값을 저장한다.
  const response = await notify({ run_id: id, status: "RUNNING" });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ run_id: id, status: "DONE" });
  expect(store.states.get(id)).toMatchObject({
    status: "DONE",
    result: "NO_CHANGE",
    approvable: false,
    eventCount: 2,
  });
  expect(store.states.get(id)!.finishedAt).toEqual(
    new Date("2026-12-08T01:05:00Z")
  );
  expect(store.lockHolder()).toBeNull();
});

test("같은 알림이 다시 와도 한 번 받은 것과 결과가 같다", async () => {
  const { harness, runs, store } = await maintenanceFixture();
  const notify = await notifyingApp({ maintenanceRuns: runs });
  await runs.start();
  const id = [...store.states.keys()][0]!;
  harness.artifacts.set(id, { report: "# 변경 없음" });
  harness.update(id, done);
  await notify({ run_id: id });
  const once = structuredClone(store.states.get(id));
  const readsAfterFirst = harness.requests.length;
  expect((await notify({ run_id: id })).status).toBe(200);
  expect(store.states.get(id)).toEqual(once);
  // 끝난 실행은 AI를 다시 부르지 않는다.
  expect(harness.requests).toHaveLength(readsAfterFirst);
});

test("끝나지 않은 실행의 알림을 되풀이해도 이벤트는 순번마다 한 번만 남는다", async () => {
  const { harness, runs, store } = await maintenanceFixture();
  await runs.start();
  const id = [...store.states.keys()][0]!;
  harness.update(id, { events: events.slice(0, 1) });
  await runs.sync(id);
  await runs.sync(id);
  expect(store.states.get(id)!.eventCount).toBe(1);
  harness.update(id, { events });
  await runs.sync(id);
  expect(store.states.get(id)).toMatchObject({
    status: "RUNNING",
    eventCount: 2,
  });
  expect(store.lockHolder()).toBe(id);
});

test("알림이 없어도 실행 ID로 조회해 저장 상태를 따라잡는다", async () => {
  const { harness, runs, store } = await maintenanceFixture();
  await runs.start();
  const id = [...store.states.keys()][0]!;
  harness.update(id, {
    status: "ERROR",
    error: "제한 시간을 넘겼다",
    finished_at: "2026-12-08T01:15:00Z",
  });
  const synced = await runs.sync(id);
  expect(synced).toMatchObject({
    ok: true,
    value: { status: "ERROR", errorMessage: "제한 시간을 넘겼다" },
  });
  expect(store.lockHolder()).toBeNull();
});

test("AI에 연결하지 못하면 저장 상태를 그대로 두고 503으로 알린다", async () => {
  const { harness, runs, store } = await maintenanceFixture();
  const notify = await notifyingApp({ maintenanceRuns: runs });
  await runs.start();
  const id = [...store.states.keys()][0]!;
  harness.stop();
  const response = await notify({ run_id: id });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    code: "MAINTENANCE_HARNESS_UNAVAILABLE",
  });
  expect(store.states.get(id)!.status).toBe("RUNNING");
  expect(store.lockHolder()).toBe(id);
});

test("모르는 실행의 알림은 404, 형식이 틀린 알림은 400이다", async () => {
  const { runs } = await maintenanceFixture();
  const notify = await notifyingApp({ maintenanceRuns: runs });
  expect((await notify({ run_id: "none" })).status).toBe(404);
  const invalid = await notify({ run_id: "../x" });
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toMatchObject({
    code: "INVALID_MAINTENANCE_NOTIFICATION",
  });
  expect((await notify({})).status).toBe(400);
});

// 값 목록이 계약·마이그레이션과 어긋나면 DB가 AI의 정상 응답을 거절하거나 잘못된 값을 받는다.
const contractsDir = resolve(import.meta.dirname, "../../contracts");
const readJson = (file: string) =>
  JSON.parse(readFileSync(resolve(contractsDir, file), "utf8"));
const migration = readFileSync(
  resolve(
    import.meta.dirname,
    "../prisma/migrations/20261208000000_maintenance_run_notifications/migration.sql"
  ),
  "utf8"
);
// 입력 종류의 CHECK는 #387 이후 마이그레이션이 넓혀 왔으므로 가장 나중 것을 읽는다.
const inputKindMigration = readFileSync(
  resolve(
    import.meta.dirname,
    "../prisma/migrations/20261208200000_maintenance_run_revalidation_input/migration.sql"
  ),
  "utf8"
);
const sqlList = (values: readonly string[]) =>
  values.map((value) => `'${value}'`).join(", ");

test("저장하는 값 목록은 계약과 마이그레이션의 CHECK 제약과 같다", () => {
  const run = readJson("maintenance-run.schema.json");
  expect([...maintenanceStages]).toEqual(run.$defs.Stage.enum);
  expect([...maintenanceInputKinds]).toEqual(run.properties.input_kind.enum);
  expect([...maintenanceStatuses]).toEqual(run.properties.status.enum);
  expect([...maintenanceTargets]).toEqual(run.properties.target.enum);
  expect(migration).toContain(`IN (${sqlList(maintenanceStages)})`);
  expect(inputKindMigration).toContain(
    `IN (${sqlList(maintenanceInputKinds)})`
  );
  expect(migration).toContain(`IN (${sqlList(maintenanceTargets)})`);
});
