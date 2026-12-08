import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { describe, expect, onTestFinished, test } from "vitest";
import { createHarnessRuns } from "../src/clients/maintenance-harness.js";
import { createPolicyOperationsRepository } from "../src/repositories/policy-operations.js";
import {
  createMaintenanceRuns,
  type MaintenanceRunRepository,
} from "../src/services/maintenance-run.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { inMemoryMaintenanceRepository } from "./support/maintenance.js";
import { withTestPrisma } from "./support/mysql.js";
import { createTestApp, testInternalToken } from "./support/test-app.js";

// #364의 ⑥ BE 구간: BE가 실행을 시작하고, AI의 알림을 받아 저장하고, 승인 가능한 수정안을 저장한다.
// AI는 실제 FastAPI 앱을 자식 프로세스로 띄운다(`ai/tests/replay_server.py`). 보관본 재생 수집, 시험 전용
// 스냅샷 폴더와 정책 원본 사본 저장소, 정해 둔 답을 주는 가짜 모델, 검증 대역을 쓰므로 네트워크·Docker·
// LLM 키가 필요 없다. BE는 이 프로세스 안에서 실제 Service·HTTP 클라이언트·내부 알림 경로로 돈다.

const aiDirectory = resolve(import.meta.dirname, "../../ai");
const pages = join(aiDirectory, "tests", "fixtures", "pages");
const source = "mhlw-personal-import";
const oldPage = "mhlw_en_2026-12-07";
const newPage = "mhlw_en_hypothetical_other-1-month";
const sha256 = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

const uv = spawnSync("uv", ["--version"]);
const uvAvailable = uv.status === 0;
const databaseUrl = process.env.TEST_DATABASE_URL;

interface Ai {
  url: string;
  baseCommit: string;
  publish(page: string): void;
}

/** 보관본 재생 AI 서버를 띄운다. `notifyUrl`이 없으면 알림을 보내지 않는다. */
async function startAi(notifyUrl: string | undefined): Promise<Ai> {
  const workdir = mkdtempSync(join(tmpdir(), "yakgwa-e2e-"));
  const archive = join(workdir, "archive");
  mkdirSync(archive);
  const child: ChildProcess = spawn(
    "uv",
    ["run", "--locked", "python", "tests/replay_server.py", workdir],
    {
      cwd: aiDirectory,
      detached: true,
      env: {
        ...process.env,
        AI_INTERNAL_TOKEN: testInternalToken,
        PYTHONWARNINGS: "ignore::DeprecationWarning",
        ...(notifyUrl && { BE_INTERNAL_URL: notifyUrl }),
      },
      stdio: ["ignore", "pipe", "inherit"],
    }
  );
  onTestFinished(() => {
    try {
      if (child.pid) process.kill(-child.pid);
    } catch {
      // 이미 끝난 프로세스 그룹이다
    }
  });
  const lines = createInterface({ input: child.stdout! });
  const [line] = (await Promise.race([
    once(lines, "line"),
    once(child, "exit").then(() => {
      throw new Error("AI 서버가 뜨기 전에 끝났다");
    }),
  ])) as [string];
  const { url, base_commit: baseCommit } = JSON.parse(line) as {
    url: string;
    base_commit: string;
  };
  await until(async () => {
    try {
      const health = await fetch(`${url}/health`, {
        headers: { "x-internal-token": testInternalToken },
      });
      return health.ok;
    } catch {
      return false;
    }
  }, "AI 서버가 요청을 받지 않는다");
  return {
    url,
    baseCommit,
    publish: (page) =>
      copyFileSync(
        join(pages, `${page}.html`),
        join(archive, `${source}.html`)
      ),
  };
}

async function until(check: () => Promise<boolean>, message: string) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(message);
}

/** 아무도 받지 않는 주소(끊긴 알림 경로) */
async function deadUrl() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return `http://127.0.0.1:${port}`;
}

/** BE에 저장된 결과 중 시험이 맞춰 보는 것(저장소 종류와 관계없이 같은 모양) */
interface Stored {
  status: string;
  result: string | null;
  approvable: boolean | null;
  outputsStored: boolean;
  hasEvents: boolean;
  proposal: {
    versions: number;
    approvable: boolean;
    patch: string;
    report: string;
    previousHash: string | null;
    newHash: string;
  } | null;
  report: string | null;
}

interface Backend {
  repository: MaintenanceRunRepository;
  baseline: { id: string; policyCommitSha: string };
  stored(id: string): Promise<Stored | null>;
}

type ProposalJson = {
  snapshots: { previous_hash?: string | null; new_hash: string }[];
};

function memoryBackend(baseCommit: string): Backend {
  const store = inMemoryMaintenanceRepository([source]);
  return {
    repository: store.repository,
    baseline: { id: "release-e2e", policyCommitSha: baseCommit },
    async stored(id) {
      const state = store.states.get(id);
      if (!state) return null;
      const proposal = store.proposals.get(id);
      const snapshot = (proposal?.proposalJson as ProposalJson | undefined)
        ?.snapshots[0];
      return {
        status: state.status,
        result: state.result,
        approvable: state.approvable,
        outputsStored: state.outputsStored,
        hasEvents: state.eventCount > 0,
        proposal: proposal
          ? {
              versions: 1,
              approvable: proposal.approvable,
              patch: proposal.patchText,
              report: proposal.reportText,
              previousHash: snapshot?.previous_hash ?? null,
              newHash: snapshot!.new_hash,
            }
          : null,
        report: store.reports.get(id) ?? null,
      };
    },
  };
}

async function mysqlBackend(
  db: PrismaClient,
  baseCommit: string
): Promise<Backend> {
  const release = await db.policyRelease.create({
    data: {
      policyCommitSha: baseCommit,
      reviewedOn: new Date(),
      creationPath: "INITIAL_SEED",
    },
  });
  await db.sourceDocument.upsert({
    where: { id: source },
    update: {},
    create: { id: source, authority: "MHLW", url: "https://example.test/" },
  });
  // 시험 전용 DB의 유일한 진행 중 실행 잠금을 비운다(다른 시험이 남긴 값).
  await db.policyOperationLock.updateMany({
    data: { maintenanceRunId: null, deploymentAttemptId: null },
  });
  const operations = createPolicyOperationsRepository(db);
  return {
    repository: operations,
    baseline: { id: release.id, policyCommitSha: baseCommit },
    async stored(id) {
      const state = await operations.findMaintenance(id);
      if (!state) return null;
      const versions = await db.changeProposalVersion.findMany({
        where: { maintenanceRunId: id },
      });
      const run = await db.maintenanceRun.findUniqueOrThrow({ where: { id } });
      const [version] = versions;
      const snapshot = (version?.proposalJson as ProposalJson | undefined)
        ?.snapshots[0];
      return {
        status: state.status,
        result: state.result,
        approvable: state.approvable,
        outputsStored: state.outputsStored,
        hasEvents: state.eventCount > 0,
        proposal: version
          ? {
              versions: versions.length,
              approvable: version.approvable,
              patch: version.patchText,
              report: version.reportText,
              previousHash: snapshot?.previous_hash ?? null,
              newHash: snapshot!.new_hash,
            }
          : null,
        report: run.reportText,
      };
    },
  };
}

/** BE를 열어 AI를 띄우고, 사례(기준본 심기 → 새 판)를 BE로 시작해 BE에 저장된 결과를 돌려준다. */
async function runCases(
  makeBackend: (baseCommit: string) => Backend | Promise<Backend>,
  { notificationCut }: { notificationCut: boolean }
) {
  // BE는 알림을 받을 주소가 필요하므로 AI보다 먼저 열고, 저장소는 AI의 기준 커밋을 안 뒤 잇는다.
  const late: { runs?: ReturnType<typeof createMaintenanceRuns> } = {};
  const lazy = () => late.runs!;
  const app = createTestApp({
    maintenanceRuns: {
      start: (o) => lazy().start(o),
      sync: (id) => lazy().sync(id),
    },
  });
  const server = app.listen(0, "127.0.0.1");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server, "listening");
  const beUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const ai = await startAi(notificationCut ? await deadUrl() : beUrl);
  const backend = await makeBackend(ai.baseCommit);
  const runs = (late.runs = createMaintenanceRuns({
    repository: backend.repository,
    harness: createHarnessRuns(ai.url, testInternalToken),
    activeRelease: async () => backend.baseline,
  }));

  /** BE로 운영 실행(`official_sources`)을 시작하고, 결과가 BE에 저장될 때까지 기다린다. */
  async function runOnce(page: string) {
    ai.publish(page);
    const started = await runs.start({
      input: { kind: "official_sources", sourceIds: [source] },
    });
    if (!started.ok)
      throw new Error(`BE가 실행을 시작하지 못했다: ${started.failure}`);
    const id = started.value.id;
    expect(started.value).toMatchObject({
      inputKind: "official_sources",
      target: "backend",
    });
    // AI가 끝날 때까지 기다린다(BE를 거치지 않고 AI에서만 읽는다).
    await until(async () => {
      const response = await fetch(`${ai.url}/runs/${id}`, {
        headers: { "x-internal-token": testInternalToken },
      });
      const body = (await response.json()) as { status: string };
      return body.status === "DONE" || body.status === "ERROR";
    }, "AI 실행이 끝나지 않는다");
    if (notificationCut) {
      // 알림이 끊겼으니 BE는 아직 끝난 것을 모른다. 조회로 따라잡는다.
      expect(await backend.stored(id)).toMatchObject({
        status: expect.stringMatching(/^(QUEUED|RUNNING)$/),
        outputsStored: false,
      });
      const caught = await runs.sync(id);
      expect(caught.ok).toBe(true);
      // 같은 조회를 되풀이해도 결과가 같다
      const before = await backend.stored(id);
      await runs.sync(id);
      expect(await backend.stored(id)).toEqual(before);
    } else {
      await until(
        async () => (await backend.stored(id))?.outputsStored === true,
        "BE가 알림을 받아 결과를 저장하지 않는다"
      );
    }
    return (await backend.stored(id))!;
  }

  return {
    ai,
    baseline: await runOnce(oldPage),
    changed: await runOnce(newPage),
  };
}

/** 두 사례의 BE 저장 결과가 기대와 맞는지 확인한다. */
function expectCases(cases: Awaited<ReturnType<typeof runCases>>) {
  const { baseline, changed } = cases;
  // 기준본 심기: 처음 점검이라 기준 스냅샷만 저장한다. 변경 보고서만 남고 수정안은 없다.
  expect(baseline).toMatchObject({
    status: "DONE",
    result: "NO_CHANGE",
    approvable: false,
    outputsStored: true,
    hasEvents: true,
    proposal: null,
  });
  expect(baseline.report).toBeTruthy();
  // 규정 변경 사례: 승인 가능한 수정안 버전 1번과 비교한 원문 스냅샷 해시
  expect(changed).toMatchObject({
    status: "DONE",
    result: "VALIDATED",
    approvable: true,
    outputsStored: true,
    hasEvents: true,
    report: null,
    proposal: {
      versions: 1,
      approvable: true,
      previousHash: sha256(join(pages, `${oldPage}.html`)),
      newHash: sha256(join(pages, `${newPage}.html`)),
    },
  });
  expect(changed.proposal!.patch).toContain("jp-days-supply-other");
  expect(changed.proposal!.report).toBeTruthy();
}

describe.skipIf(!uvAvailable)(
  "BE 구간: AI 보관본 재생을 BE가 시작·저장한다",
  () => {
    test("메모리 저장소: 알림을 받아 저장하고 승인 가능한 수정안을 남긴다", async () => {
      expectCases(await runCases(memoryBackend, { notificationCut: false }));
    }, 120_000);

    test("메모리 저장소: 알림을 끊어도 조회로 따라잡아 같은 결과를 저장한다", async () => {
      const cut = await runCases(memoryBackend, { notificationCut: true });
      expectCases(cut);
      const notified = await runCases(memoryBackend, {
        notificationCut: false,
      });
      expect(cut.changed.proposal!.patch).toBe(
        notified.changed.proposal!.patch
      );
    }, 240_000);

    test.skipIf(!databaseUrl)(
      "MySQL: 알림을 받아 저장하고, 알림을 끊어도 조회로 따라잡아 같은 결과를 저장한다",
      async () => {
        await withTestPrisma(async (db) => {
          const notified = await runCases((sha) => mysqlBackend(db, sha), {
            notificationCut: false,
          });
          expectCases(notified);
          const cut = await runCases((sha) => mysqlBackend(db, sha), {
            notificationCut: true,
          });
          expectCases(cut);
          expect(cut.changed.proposal!.patch).toBe(
            notified.changed.proposal!.patch
          );
        });
      },
      240_000
    );
  }
);
