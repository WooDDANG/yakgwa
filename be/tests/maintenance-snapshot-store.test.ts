import { createHash } from "node:crypto";
import request from "supertest";
import { expect, test } from "vitest";
import { createHarnessRuns } from "../src/clients/maintenance-harness.js";
import { silentLogger } from "../src/config/logger.js";
import { createMaintenanceRuns } from "../src/services/maintenance-run.js";
import {
  createSnapshotArchiver,
  maxStoredSnapshotBytes,
  type MaintenanceSnapshotStore,
} from "../src/services/maintenance-snapshot-store.js";
import {
  createMaintenanceRunViews,
  type SnapshotReader,
} from "../src/services/maintenance-run-view.js";
import {
  fakeHarness,
  harnessToken,
  inMemoryMaintenanceRepository,
} from "./support/maintenance.js";
import { createTestApp } from "./support/test-app.js";

const sha = (text: string | Uint8Array) =>
  createHash("sha256").update(text).digest("hex");

const oldPage = "<html>이전 원문</html>";
const newPage = "<html>새 원문</html>";
const evidencePage = "<html>근거 원문</html>";
const report = "# 변경 보고서\n";

function memoryStore() {
  const saved = new Map<string, { bytes: Uint8Array; format: string }>();
  let saves = 0;
  const store: MaintenanceSnapshotStore = {
    async has(hash) {
      return saved.has(hash);
    },
    async save(hash, bytes, format) {
      saves += 1;
      saved.set(hash, { bytes, format });
    },
    async find(hash) {
      return saved.get(hash)?.bytes ?? null;
    },
  };
  return { store, saved, saveCount: () => saves };
}

const sourceChecks = (previous: string, current: string) => ({
  sources: [
    {
      source_id: "src-a",
      status: "changed",
      previous_hash: sha(previous),
      current_hash: sha(current),
    },
  ],
});

/** 끝난 실행을 만들고 동기화한다. 스냅샷 저장소는 시험이 정한다. */
async function syncedRun(
  options: {
    store?: MaintenanceSnapshotStore;
    pages?: Record<string, string>;
    withProposal?: boolean;
  } = {}
) {
  const harness = await fakeHarness();
  const memory = inMemoryMaintenanceRepository();
  const runs = createMaintenanceRuns({
    repository: memory.repository,
    harness: createHarnessRuns(harness.url, harnessToken),
    latestRelease: async () => ({
      id: "00000000-0000-4000-8000-000000000001",
      policyCommitSha: "a".repeat(40),
    }),
    snapshotStore: options.store,
  });
  await runs.start();
  const id = [...memory.states.keys()][0]!;
  for (const [hash, page] of Object.entries(
    options.pages ?? {
      [sha(oldPage)]: oldPage,
      [sha(newPage)]: newPage,
      [sha(evidencePage)]: evidencePage,
    }
  ))
    harness.snapshots.set(hash, page);
  const diff = "diff --git a/x b/x\n+변경\n";
  harness.artifacts.set(
    id,
    options.withProposal
      ? {
          proposal: {
            run_id: id,
            status: "VALIDATED",
            base_commit: null,
            proposal_hash: sha(diff),
            approvable: true,
            snapshots: [],
            validation_attempts: [],
            regulation_deltas: [
              {
                id: "c1",
                evidence: [
                  {
                    sourceId: "src-a",
                    snapshotSha256: sha(evidencePage),
                    locator: "p1",
                    excerpt: "근거",
                  },
                  // 같은 해시는 한 번만 저장한다
                  {
                    sourceId: "src-a",
                    snapshotSha256: sha(evidencePage),
                    locator: "p2",
                    excerpt: "근거2",
                  },
                ],
              },
            ],
          },
          diff,
          report,
          sourceChecks: sourceChecks(oldPage, newPage),
        }
      : { report, sourceChecks: sourceChecks(newPage, newPage) }
  );
  harness.update(id, {
    status: "DONE",
    result: options.withProposal ? "VALIDATED" : "NO_CHANGE",
    approvable: !!options.withProposal,
    finished_at: "2026-12-08T01:05:00Z",
  });
  const synced = await runs.sync(id);
  return { synced, harness, id };
}

test("수정안 실행은 근거와 점검 내역의 해시를 한 번씩만 저장한다", async () => {
  const { store, saved, saveCount } = memoryStore();
  const { synced, harness } = await syncedRun({ store, withProposal: true });
  expect(synced).toMatchObject({ ok: true, value: { outputsStored: true } });
  expect(new Set(saved.keys())).toEqual(
    new Set([sha(oldPage), sha(newPage), sha(evidencePage)])
  );
  expect(saveCount()).toBe(3);
  expect(saved.get(sha(newPage))).toMatchObject({ format: "text" });
  expect(
    harness.requests.filter(
      ({ url }) => url === `/snapshots/${sha(evidencePage)}`
    )
  ).toHaveLength(1);
});

test("변경 없음 실행도 현재 판 해시를 저장하고, 이미 있는 해시는 다시 받지 않는다", async () => {
  const { store, saved } = memoryStore();
  saved.set(sha(newPage), { bytes: Buffer.from("있음"), format: "text" });
  const { harness } = await syncedRun({ store });
  expect([...saved.keys()]).toEqual([sha(newPage)]);
  expect(saved.get(sha(newPage))!.bytes).toEqual(Buffer.from("있음"));
  expect(
    harness.requests.some(({ url }) => url.startsWith("/snapshots/"))
  ).toBe(false);
});

test("내용이 해시와 맞지 않으면 저장하지 않고 동기화는 성공한다", async () => {
  const { store, saved } = memoryStore();
  const { synced } = await syncedRun({
    store,
    withProposal: true,
    pages: {
      [sha(oldPage)]: "다른 내용",
      [sha(newPage)]: newPage,
      [sha(evidencePage)]: evidencePage,
    },
  });
  expect(synced.ok).toBe(true);
  expect(saved.has(sha(oldPage))).toBe(false);
  expect(saved.has(sha(newPage))).toBe(true);
});

test("저장 상한을 넘는 원문은 건너뛴다", async () => {
  const big = "x".repeat(maxStoredSnapshotBytes + 1);
  const { store, saved } = memoryStore();
  const { synced } = await syncedRun({
    store,
    pages: { [sha(newPage)]: newPage, [sha(big)]: big },
    withProposal: false,
  });
  expect(synced.ok).toBe(true);
  expect(saved.has(sha(newPage))).toBe(true);
  const { store: store2, saved: saved2 } = memoryStore();
  await syncedRun({ store: store2, pages: { [sha(newPage)]: big } });
  expect(saved2.size).toBe(0);
});

test("AI에서 원문을 받지 못하거나 저장소가 실패해도 실행 동기화는 성공한다", async () => {
  const none = memoryStore();
  const missing = await syncedRun({ store: none.store, pages: {} });
  expect(missing.synced).toMatchObject({
    ok: true,
    value: { outputsStored: true },
  });
  expect(none.saved.size).toBe(0);

  const failing: MaintenanceSnapshotStore = {
    has: async () => false,
    save: async () => {
      throw new Error("DB 오류");
    },
    find: async () => null,
  };
  const broken = await syncedRun({ store: failing });
  expect(broken.synced).toMatchObject({
    ok: true,
    value: { outputsStored: true },
  });
});

function viewAppWith(
  readSnapshot: SnapshotReader,
  store: Pick<MaintenanceSnapshotStore, "find">
) {
  const run = {
    id: "run-1",
    status: "DONE",
    result: "NO_CHANGE",
    inputKind: "official_sources",
    target: "backend",
    errorMessage: null,
    startedAt: new Date("2026-12-08T00:59:00Z"),
    finishedAt: new Date("2026-12-08T01:05:00Z"),
    eventCount: 0,
    latestStage: null,
    applyModes: [],
    reviewState: null,
    title: null,
    reportText: null,
    proposals: [],
    snapshots: [],
    revalidates: null,
    sourceChecksJson: sourceChecks(newPage, newPage),
    sourceDocuments: [
      {
        id: "src-a",
        authority: "MHLW",
        url: "https://example.test/a",
        snapshots: [
          {
            sha256: sha(newPage),
            capturedAt: new Date("2026-12-08T00:50:00Z"),
          },
        ],
      },
    ],
    events: [],
  } as never;
  return createTestApp({
    maintenanceRunViews: createMaintenanceRunViews(
      { listRecent: async () => [], find: async () => run },
      readSnapshot,
      store
    ),
  });
}
const okBytes = async (text: string) => ({
  ok: true as const,
  bytes: new Uint8Array(Buffer.from(text)),
});
const url = `/api/maintenance-runs/run-1/snapshots/${sha(newPage)}`;

test("조회는 DB를 먼저 보고 안전 헤더로 내주며 AI는 묻지 않는다", async () => {
  const asked: string[] = [];
  const app = viewAppWith(
    async (hash) => {
      asked.push(hash);
      return { ok: false, failure: "not_found" };
    },
    { find: async () => new Uint8Array(Buffer.from("보관본")) }
  );
  const response = await request(app).get(url);
  expect(response.status).toBe(200);
  expect(response.text).toBe("보관본");
  expect(response.headers).toMatchObject({
    "x-content-type-options": "nosniff",
    "content-security-policy": "sandbox",
    "content-type": "text/plain; charset=utf-8",
  });
  expect(asked).toEqual([]);

  const pdf = viewAppWith(() => okBytes("x"), {
    find: async () => new Uint8Array(Buffer.from("%PDF-1.7 ...")),
  });
  const pdfResponse = await request(pdf).get(url);
  expect(pdfResponse.headers["content-type"]).toBe("application/pdf");
  expect(pdfResponse.headers["x-content-type-options"]).toBe("nosniff");
  expect(pdfResponse.headers["content-security-policy"]).not.toBe("sandbox");
});

test("DB에 없으면 AI에 묻고, 둘 다 없으면 404 MAINTENANCE_SNAPSHOT_NOT_FOUND", async () => {
  const viaAi = viewAppWith(() => okBytes("AI 본문"), {
    find: async () => null,
  });
  expect((await request(viaAi).get(url)).text).toBe("AI 본문");
  const neither = viewAppWith(
    async () => ({ ok: false, failure: "not_found" }),
    { find: async () => null }
  );
  const response = await request(neither).get(url);
  expect(response.status).toBe(404);
  expect(JSON.stringify(response.body)).toContain(
    "MAINTENANCE_SNAPSHOT_NOT_FOUND"
  );
});

test("AI가 응답하지 않아도 보관은 시간 상한에서 끝난다", async () => {
  const archive = createSnapshotArchiver({
    store: memoryStore().store,
    readSnapshot: () => new Promise(() => {}),
    logger: silentLogger,
    timeoutMs: 20,
  });
  await expect(archive("run-1", [sha(newPage)])).resolves.toBeUndefined();
});
