import { z } from "zod";
import {
  maintenanceInputKinds,
  maintenanceStages,
  maintenanceTargets,
  validationKinds,
  type HarnessRun,
  type HarnessStartRequest,
  type ProposalSnapshot,
  type ProposalValidationAttempt,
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
  result: z
    .enum(["UNVALIDATED", "VALIDATED", "NO_CHANGE", "ESCALATED", "FAILED"])
    .nullable(),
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

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const timestamp = z.iso.datetime({ offset: true });

// AI `proposal.json`(contracts/change-proposal.schema.json) 중 BE가 읽는 필드. 나머지는 원문 그대로 저장한다.
const harnessProposal = z.object({
  run_id: z.string(),
  status: z.enum(["UNVALIDATED", "VALIDATED", "FAILED"]),
  base_commit: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .nullable(),
  proposal_hash: sha256.nullable(),
  approvable: z.boolean(),
  snapshots: z.array(
    z.object({
      source_id: z.string().min(1),
      fetched_at: timestamp,
      previous_hash: sha256.nullish(),
      new_hash: sha256,
    })
  ),
  validation_attempts: z.array(
    z.object({
      kind: z.enum(validationKinds),
      started_at: timestamp,
      finished_at: timestamp,
      ok: z.boolean(),
      log_sha256: sha256,
    })
  ),
});

/** AI가 알려 준 수정안(`proposal.json`) 중 BE가 맞춰 보는 부분과 원문 */
export interface HarnessProposal {
  runId: string;
  status: "UNVALIDATED" | "VALIDATED" | "FAILED";
  baseCommit: string | null;
  proposalHash: string | null;
  approvable: boolean;
  snapshots: ProposalSnapshot[];
  validationAttempts: ProposalValidationAttempt[];
  raw: unknown;
}

function toHarnessProposal(
  body: z.infer<typeof harnessProposal>,
  raw: unknown
): HarnessProposal {
  const attempts = (raw as { validation_attempts: unknown[] })
    .validation_attempts;
  return {
    runId: body.run_id,
    status: body.status,
    baseCommit: body.base_commit,
    proposalHash: body.proposal_hash,
    approvable: body.approvable,
    snapshots: body.snapshots.map((snapshot) => ({
      sourceId: snapshot.source_id,
      fetchedAt: new Date(snapshot.fetched_at),
      previousHash: snapshot.previous_hash ?? null,
      newHash: snapshot.new_hash,
    })),
    validationAttempts: body.validation_attempts.map((attempt, index) => ({
      kind: attempt.kind,
      startedAt: new Date(attempt.started_at),
      finishedAt: new Date(attempt.finished_at),
      ok: attempt.ok,
      logSha256: attempt.log_sha256,
      raw: attempts[index],
    })),
    raw,
  };
}

/** `not_found` AI에 그 산출물이 없음(404), `invalid` 받은 본문이 계약에 맞지 않음 */
export type HarnessFetchFailure = "not_found" | "unavailable";
export type HarnessProposalResult =
  | { ok: true; proposal: HarnessProposal }
  | { ok: false; failure: HarnessFetchFailure | "invalid" };
export type HarnessTextResult =
  | { ok: true; text: string; bytes: Uint8Array }
  | { ok: false; failure: HarnessFetchFailure };
export type HarnessBytesResult =
  { ok: true; bytes: Uint8Array } | { ok: false; failure: HarnessFetchFailure };
/**
 * 출처 점검 내역(`GET /runs/{id}/source-checks`). 화면에만 쓰는 선택 산출물이라 BE는 모양을 검사하지 않고
 * JSON 원문을 저장한다. 하네스가 내역을 만들지 않았거나 그 경로가 없으면 `not_found`다.
 */
export type HarnessSourceChecksResult =
  | { ok: true; json: unknown }
  | { ok: false; failure: HarnessFetchFailure | "invalid" };

export type HarnessStartResult =
  | { ok: true; run: HarnessRun }
  /** `busy` AI의 동시 실행 상한에 닿았거나 같은 실행 ID가 있음(409), `rejected` 요청이 계약에 맞지 않음(422) */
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

  async function fetchBytes(path: string): Promise<HarnessBytesResult> {
    try {
      const response = await fetch(new URL(path, serviceUrl), {
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 404) {
        await response.body?.cancel();
        return { ok: false, failure: "not_found" };
      }
      if (response.status !== 200) {
        await response.body?.cancel();
        return { ok: false, failure: "unavailable" };
      }
      return { ok: true, bytes: new Uint8Array(await response.arrayBuffer()) };
    } catch {
      return { ok: false, failure: "unavailable" };
    }
  }

  async function fetchText(path: string): Promise<HarnessTextResult> {
    const fetched = await fetchBytes(path);
    if (!fetched.ok) return fetched;
    return {
      ok: true,
      bytes: fetched.bytes,
      text: Buffer.from(fetched.bytes).toString("utf8"),
    };
  }

  async function fetchJson(
    path: string
  ): Promise<
    | { ok: true; json: unknown }
    | { ok: false; failure: HarnessFetchFailure | "invalid" }
  > {
    const fetched = await fetchBytes(path);
    if (!fetched.ok) return fetched;
    try {
      return {
        ok: true,
        json: JSON.parse(Buffer.from(fetched.bytes).toString("utf8")),
      };
    } catch {
      return { ok: false, failure: "invalid" };
    }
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
              ...(request.input.replayCase && {
                replay_case: request.input.replayCase,
              }),
            },
            // 보관본 재생은 가짜 원문이라 승인할 수 없는 시연 요청으로만 보낸다
            purpose: request.input.replayCase ? "demo" : "operation",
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

    /** 끝난 실행의 수정안(`GET /runs/{id}/proposal`). 검증 통과·검증 실패 실행에만 있다. */
    async proposal(runId: string): Promise<HarnessProposalResult> {
      const fetched = await fetchJson(
        `/runs/${encodeURIComponent(runId)}/proposal`
      );
      if (!fetched.ok) return fetched;
      const parsed = harnessProposal.safeParse(fetched.json);
      return parsed.success
        ? { ok: true, proposal: toHarnessProposal(parsed.data, fetched.json) }
        : { ok: false, failure: "invalid" };
    },

    /** 수정안의 diff(`GET /runs/{id}/diff`) */
    diff: (runId: string) =>
      fetchText(`/runs/${encodeURIComponent(runId)}/diff`),

    /** 변경 보고서(`GET /runs/{id}/report`). 수정안이 없는 실행 결과에도 있다. */
    report: (runId: string) =>
      fetchText(`/runs/${encodeURIComponent(runId)}/report`),

    /** 출처 점검 내역(`GET /runs/{id}/source-checks`). 수정안이 없는 실행 결과에도 있을 수 있다. */
    async sourceChecks(runId: string): Promise<HarnessSourceChecksResult> {
      const fetched = await fetchJson(
        `/runs/${encodeURIComponent(runId)}/source-checks`
      );
      if (!fetched.ok) return fetched;
      return fetched.json !== null && typeof fetched.json === "object"
        ? { ok: true, json: fetched.json }
        : { ok: false, failure: "invalid" };
    },

    /** 원문 스냅샷을 해시로 읽는다(`GET /snapshots/{sha256}`, #186) */
    snapshot: (hash: string) => fetchBytes(`/snapshots/${hash}`),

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
