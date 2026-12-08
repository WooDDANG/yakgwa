import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { onTestFinished } from "vitest";
import { createHarnessRuns } from "../../src/clients/maintenance-harness.js";
import {
  isFinished,
  type HarnessRun,
  type MaintenanceRunState,
} from "../../src/entity/maintenance-run.js";
import {
  createMaintenanceRuns,
  type MaintenanceRunRepository,
} from "../../src/services/maintenance-run.js";

export const harnessToken = "harness-token";

/** AI `MaintenanceRun` 응답 본문(snake_case)에서 시험이 바꾸는 부분 */
export interface FakeRun {
  run_id: string;
  status: "QUEUED" | "RUNNING" | "DONE" | "ERROR";
  result: "VALIDATED" | "NO_CHANGE" | "ESCALATED" | "FAILED" | null;
  approvable: boolean | null;
  error: string | null;
  finished_at: string | null;
  events: { at: string; stage: string; message_ko: string }[];
  input_kind: string;
  target: string;
}

async function readBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * AI 하네스 대신 쓰는 테스트용 HTTP 서버(#18의 방식). 실제 `createHarnessRuns`가 이 서버에
 * 요청을 보내므로 경로·헤더·본문 형식까지 함께 시험한다.
 */
export async function fakeHarness() {
  const runs = new Map<string, FakeRun>();
  const requests: { method: string; url: string; body: unknown }[] = [];
  /** 다음 `POST /runs`에 이 상태와 본문으로 답한다. */
  let nextStart: { status: number; body: unknown } | null = null;

  const server = createServer(
    async (request: IncomingMessage, response: ServerResponse) => {
      const raw = await readBody(request);
      const body: unknown = raw ? JSON.parse(raw) : undefined;
      requests.push({
        method: request.method ?? "",
        url: request.url ?? "",
        body,
      });
      const reply = (status: number, value: unknown) =>
        response
          .writeHead(status, { "content-type": "application/json" })
          .end(JSON.stringify(value));
      if (request.headers["x-internal-token"] !== harnessToken) {
        reply(401, { detail: "토큰이 틀렸다" });
        return;
      }
      if (request.method === "POST" && request.url === "/runs") {
        if (nextStart) {
          const { status, body: answer } = nextStart;
          nextStart = null;
          reply(status, answer);
          return;
        }
        const { run_id: id, input } = body as {
          run_id: string;
          input: { kind: string };
        };
        const run: FakeRun = {
          run_id: id,
          status: "RUNNING",
          result: null,
          approvable: null,
          error: null,
          finished_at: null,
          events: [],
          input_kind: input.kind,
          target: "backend",
        };
        runs.set(id, run);
        reply(202, run);
        return;
      }
      const match = /^\/runs\/([^/]+)$/.exec(request.url ?? "");
      const run = match && runs.get(decodeURIComponent(match[1]!));
      if (request.method === "GET" && run) {
        reply(200, run);
        return;
      }
      reply(404, { detail: "그런 유지보수 실행이 없다" });
    }
  ).listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url,
    runs,
    requests,
    failNextStart(status: number, body: unknown) {
      nextStart = { status, body };
    },
    /** 실행 상태를 바꾼다(AI가 단계를 넘기거나 끝낸 것). */
    update(id: string, change: Partial<FakeRun>) {
      Object.assign(runs.get(id)!, change);
    },
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/**
 * `PolicyOperationLock`의 규칙(한 건만 진행, 끝나면 풀림, 끝난 실행은 그대로, 이벤트는 순번으로 한 번)을
 * 메모리에서 따라 한 저장소. 실제 저장소는 MySQL 시험(`maintenance-run-mysql.test.ts`)이 확인한다.
 */
export function inMemoryMaintenanceRepository() {
  const states = new Map<string, MaintenanceRunState>();
  const events = new Map<string, Set<number>>();
  let lock: string | null = null;
  const repository: MaintenanceRunRepository = {
    async startMaintenance(_baseline, options) {
      if (lock) return null;
      lock = options.id;
      states.set(options.id, {
        id: options.id,
        status: "RUNNING",
        result: null,
        approvable: null,
        inputKind: options.inputKind,
        target: options.target,
        errorMessage: null,
        startedById: options.startedById ?? null,
        startedAt: new Date(),
        finishedAt: null,
        eventCount: 0,
      });
      events.set(options.id, new Set());
      return { id: options.id };
    },
    async finishMaintenance(id, completion) {
      if (lock !== id) return false;
      Object.assign(states.get(id)!, {
        status: completion.status,
        errorMessage: completion.errorMessage ?? null,
        finishedAt: new Date(),
      });
      lock = null;
      return true;
    },
    async findMaintenance(id) {
      return states.get(id) ?? null;
    },
    async recordMaintenance(id, run: HarnessRun) {
      const state = states.get(id);
      if (!state) return null;
      if (!isFinished(state.status)) {
        Object.assign(state, {
          status: run.status,
          result: run.result,
          approvable: run.approvable,
          inputKind: run.inputKind,
          target: run.target,
          errorMessage: run.errorMessage,
          finishedAt: isFinished(run.status)
            ? (run.finishedAt ?? new Date())
            : null,
        });
        if (isFinished(run.status) && lock === id) lock = null;
        run.events.forEach((_event, seq) => events.get(id)!.add(seq));
        state.eventCount = events.get(id)!.size;
      }
      return { ...state };
    },
  };
  return { repository, states, lockHolder: () => lock };
}

/** 가짜 하네스 서버와 메모리 저장소로 조립한 유지보수 실행 Service */
export async function maintenanceFixture() {
  const harness = await fakeHarness();
  const store = inMemoryMaintenanceRepository();
  const baseline = {
    id: "00000000-0000-4000-8000-000000000001",
    policyCommitSha: "a".repeat(40),
  };
  const runs = createMaintenanceRuns({
    repository: store.repository,
    harness: createHarnessRuns(harness.url, harnessToken),
    activeRelease: async () => baseline,
  });
  return { harness, store, baseline, runs };
}
