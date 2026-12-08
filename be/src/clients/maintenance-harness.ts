import { z } from "zod";
import {
  maintenanceInputKinds,
  maintenanceStages,
  maintenanceTargets,
  type HarnessRun,
  type HarnessStartRequest,
} from "../entity/maintenance-run.js";

export function createHarnessCheck(serviceUrl: string, token: string) {
  const url = new URL("/health", serviceUrl);

  return async () => {
    const response = await fetch(url, {
      headers: { "x-internal-token": token },
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    await response.body?.cancel();
    if (!response.ok) {
      throw new Error(
        `Agentic 유지보수 하네스가 HTTP ${response.status}를 반환했다`
      );
    }
  };
}

// AI `MaintenanceRun`(contracts/maintenance-run.schema.json) 중 BE가 읽는 필드. 나머지는 무시한다.
const harnessRun = z.object({
  run_id: z.string(),
  status: z.enum(["QUEUED", "RUNNING", "DONE", "ERROR"]),
  input_kind: z.enum(maintenanceInputKinds),
  target: z.enum(maintenanceTargets).nullish(),
  result: z.enum(["VALIDATED", "NO_CHANGE", "ESCALATED", "FAILED"]).nullable(),
  approvable: z.boolean().nullable(),
  error: z.string().nullable(),
  finished_at: z.iso.datetime({ offset: true }).nullable(),
  events: z.array(
    z.object({
      at: z.iso.datetime({ offset: true }),
      stage: z.enum(maintenanceStages),
      message_ko: z.string(),
    })
  ),
});

function toHarnessRun(body: z.infer<typeof harnessRun>): HarnessRun {
  return {
    runId: body.run_id,
    status: body.status,
    inputKind: body.input_kind,
    target: body.target ?? null,
    result: body.result,
    approvable: body.approvable,
    errorMessage: body.error,
    finishedAt: body.finished_at ? new Date(body.finished_at) : null,
    events: body.events.map((event) => ({
      at: new Date(event.at),
      stage: event.stage,
      message: event.message_ko,
    })),
  };
}

export type HarnessStartResult =
  | { ok: true; run: HarnessRun }
  /** `busy` 다른 실행이 진행 중이거나 같은 실행 ID가 있음(409), `rejected` 요청이 계약에 맞지 않음(422) */
  | {
      ok: false;
      failure: "busy" | "rejected" | "unavailable";
      message: string;
    };

export type HarnessReadResult =
  | { ok: true; run: HarnessRun }
  | { ok: false; failure: "not_found" | "unavailable" };

/** AI 응답 본문의 `detail`을 사람이 읽을 문장으로 줄인다. 422는 `errors` 목록을 덧붙인다. */
function describe(body: unknown, status: number) {
  const parsed = z
    .object({
      detail: z.unknown().optional(),
      errors: z.array(z.string()).optional(),
    })
    .safeParse(body);
  const detail =
    parsed.success && typeof parsed.data.detail === "string"
      ? parsed.data.detail
      : `AI가 HTTP ${status}를 반환했다`;
  const errors = parsed.success ? (parsed.data.errors ?? []) : [];
  return [detail, ...errors].join(": ");
}

/** 유지보수 하네스의 실행 시작(`POST /runs`)과 조회(`GET /runs/{id}`) 클라이언트 */
export function createHarnessRuns(serviceUrl: string, token: string) {
  const headers = { "x-internal-token": token };

  async function send(path: string, init: RequestInit = {}) {
    const response = await fetch(new URL(path, serviceUrl), {
      ...init,
      headers: { ...headers, ...init.headers },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    const body: unknown = await response.json().catch(() => null);
    return { status: response.status, body };
  }

  return {
    async start(request: HarnessStartRequest): Promise<HarnessStartResult> {
      try {
        const { status, body } = await send("/runs", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            run_id: request.runId,
            input: {
              kind: request.input.kind,
              ...(request.input.sourceIds && {
                source_ids: request.input.sourceIds,
              }),
            },
            purpose: "operation",
            target: "backend",
            base_release: request.baseRelease,
            base_commit: request.baseCommit,
          }),
        });
        if (status === 409) {
          return {
            ok: false,
            failure: "busy",
            message: describe(body, status),
          };
        }
        if (status === 422) {
          return {
            ok: false,
            failure: "rejected",
            message: describe(body, status),
          };
        }
        const parsed = harnessRun.safeParse(body);
        if (status !== 202 || !parsed.success) {
          return {
            ok: false,
            failure: "unavailable",
            message: describe(body, status),
          };
        }
        return { ok: true, run: toHarnessRun(parsed.data) };
      } catch {
        return {
          ok: false,
          failure: "unavailable",
          message: "AI 하네스에 연결하지 못했다",
        };
      }
    },

    async read(runId: string): Promise<HarnessReadResult> {
      try {
        const { status, body } = await send(
          `/runs/${encodeURIComponent(runId)}`
        );
        if (status === 404) return { ok: false, failure: "not_found" };
        const parsed = harnessRun.safeParse(body);
        if (status !== 200 || !parsed.success) {
          return { ok: false, failure: "unavailable" };
        }
        return { ok: true, run: toHarnessRun(parsed.data) };
      } catch {
        return { ok: false, failure: "unavailable" };
      }
    },
  };
}

export type HarnessRuns = ReturnType<typeof createHarnessRuns>;
