import { randomUUID } from "node:crypto";
import type { Logger } from "../config/logger.js";
import { silentLogger } from "../config/logger.js";
import type {
  HarnessRun,
  HarnessStartRequest,
  MaintenanceInput,
  MaintenanceInputKind,
  MaintenanceRunState,
  MaintenanceTarget,
} from "../entity/maintenance-run.js";
import { isFinished } from "../entity/maintenance-run.js";
import { fail, failWith, ok, type Result } from "./result.js";

/** 유지보수 실행과 반영 작업을 통틀어 한 건만 진행되게 하는 저장소(`PolicyOperationLock`) */
export interface MaintenanceRunRepository {
  startMaintenance(
    baselineReleaseId: string,
    options: {
      id: string;
      inputKind: MaintenanceInputKind;
      target: MaintenanceTarget;
      startedById?: string;
    }
  ): Promise<{ id: string } | null>;
  finishMaintenance(
    id: string,
    completion: { status: "ERROR"; errorCode: string; errorMessage: string }
  ): Promise<boolean>;
  findMaintenance(id: string): Promise<MaintenanceRunState | null>;
  recordMaintenance(
    id: string,
    run: HarnessRun
  ): Promise<MaintenanceRunState | null>;
}

export type HarnessClient = {
  start(request: HarnessStartRequest): Promise<
    | { ok: true; run: HarnessRun }
    | {
        ok: false;
        failure: "busy" | "rejected" | "unavailable";
        message: string;
      }
  >;
  read(
    runId: string
  ): Promise<
    | { ok: true; run: HarnessRun }
    | { ok: false; failure: "not_found" | "unavailable" }
  >;
};

export interface BaselineRelease {
  id: string;
  policyCommitSha: string;
}

export type StartFailure =
  | "policy_release_unavailable"
  | "maintenance_in_progress"
  | "maintenance_rejected"
  | "maintenance_conflict"
  | "maintenance_harness_unavailable";

export type SyncFailure =
  "maintenance_run_not_found" | "maintenance_harness_unavailable";

export interface MaintenanceRuns {
  /**
   * 활성 정책 버전을 기준으로 유지보수 실행을 시작한다. 한 건만 진행되도록 잠금을 먼저 잡고 AI에
   * 요청하며, AI가 받지 않으면 실행 오류로 남기고 잠금을 풀어 이유를 돌려준다.
   * `startedById`는 관리자 경로로 시작한 실행에만 준다.
   */
  start(options?: {
    startedById?: string;
    input?: MaintenanceInput;
  }): Promise<Result<MaintenanceRunState, StartFailure>>;
  /**
   * AI의 실행 상태를 다시 읽어 저장한다. 알림을 받았을 때도, 알림을 놓쳤을 때 따라잡을 때도 이 함수를 쓴다.
   * 같은 호출을 되풀이해도 한 번 한 것과 결과가 같다.
   */
  sync(runId: string): Promise<Result<MaintenanceRunState, SyncFailure>>;
}

/** 시작한 지 이만큼 지나야 AI가 모르는 실행을 잃어버린 것으로 본다. */
const startGraceMs = 60_000;

const defaultInput: MaintenanceInput = { kind: "official_sources" };

export function createMaintenanceRuns({
  repository,
  harness,
  activeRelease,
  logger = silentLogger,
  newId = randomUUID,
  now = () => new Date(),
}: {
  repository: MaintenanceRunRepository;
  harness: HarnessClient;
  /** 지금 활성인 정책 버전. 실행의 기준 릴리스·커밋이 된다. */
  activeRelease: () => Promise<BaselineRelease | null>;
  logger?: Logger;
  newId?: () => string;
  now?: () => Date;
}): MaintenanceRuns {
  async function abandon(id: string, code: string, message: string) {
    const closed = await repository.finishMaintenance(id, {
      status: "ERROR",
      errorCode: code,
      errorMessage: message,
    });
    if (!closed) logger.warn({ runId: id }, "유지보수 실행 잠금을 풀지 못했다");
  }

  return {
    async start({ startedById, input = defaultInput } = {}) {
      const baseline = await activeRelease();
      if (!baseline) return fail("policy_release_unavailable");

      const id = newId();
      const started = await repository.startMaintenance(baseline.id, {
        id,
        inputKind: input.kind,
        target: "backend",
        startedById,
      });
      if (!started) return fail("maintenance_in_progress");

      let response = await harness.start({
        runId: id,
        input,
        baseRelease: baseline.id,
        baseCommit: baseline.policyCommitSha,
      });
      if (!response.ok && response.failure === "unavailable") {
        // 응답을 못 받았어도 AI가 실행을 받았을 수 있다. 확인되기 전에는 잠금을 풀지 않는다.
        const existing = await harness.read(id);
        if (existing.ok) response = existing;
        else if (existing.failure === "unavailable") {
          logger.warn({ runId: id }, "AI의 실행 수락 여부를 확인하지 못했다");
          return fail("maintenance_harness_unavailable");
        }
      }
      if (!response.ok) {
        await abandon(
          id,
          `HARNESS_${response.failure.toUpperCase()}`,
          response.message
        );
        logger.warn(
          { runId: id, failure: response.failure },
          "AI가 유지보수 실행을 받지 않았다"
        );
        if (response.failure === "unavailable")
          return fail("maintenance_harness_unavailable");
        return failWith(
          response.failure === "busy"
            ? "maintenance_conflict"
            : "maintenance_rejected",
          { reason: response.message }
        );
      }
      const saved = await repository.recordMaintenance(id, response.run);
      if (!saved) throw new Error(`방금 만든 유지보수 실행이 없다: ${id}`);
      return ok(saved);
    },

    async sync(runId) {
      const stored = await repository.findMaintenance(runId);
      if (!stored) return fail("maintenance_run_not_found");
      if (isFinished(stored.status)) return ok(stored);

      const response = await harness.read(runId);
      if (!response.ok) {
        if (response.failure === "unavailable")
          return fail("maintenance_harness_unavailable");
        // 시작 요청이 AI에 닿기 전일 수 있으니 시작 직후에는 닫지 않는다.
        if (now().getTime() - stored.startedAt.getTime() < startGraceMs)
          return ok(stored);
        // AI에 없는 실행은 더 진행되지 않으니 실행 오류로 닫아 잠금을 푼다.
        await abandon(
          runId,
          "HARNESS_RUN_MISSING",
          "AI 하네스에 이 실행이 없다"
        );
        const closed = await repository.findMaintenance(runId);
        return closed ? ok(closed) : fail("maintenance_run_not_found");
      }
      if (response.run.runId !== runId) {
        logger.warn({ runId }, "AI가 다른 실행 ID로 답했다");
        return fail("maintenance_harness_unavailable");
      }
      const saved = await repository.recordMaintenance(runId, response.run);
      return saved ? ok(saved) : fail("maintenance_run_not_found");
    },
  };
}
