import { createHash, randomUUID } from "node:crypto";
import type { Logger } from "../config/logger.js";
import { silentLogger } from "../config/logger.js";
import type {
  HarnessBytesResult,
  HarnessProposalResult,
  HarnessSourceChecksResult,
  HarnessTextResult,
} from "../clients/maintenance-harness.js";
import type {
  HarnessRun,
  HarnessStartRequest,
  MaintenanceInput,
  MaintenanceInputKind,
  MaintenanceRunState,
  MaintenanceTarget,
  ProposalOutput,
  SnapshotRef,
  StoreProposalOutcome,
} from "../entity/maintenance-run.js";
import { hasProposal, isFinished } from "../entity/maintenance-run.js";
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
  /**
   * 수정안의 스냅샷 참조를 BE 기준으로 가른다. `unknownSources`는 BE에 출처 문서가 없는 출처 ID,
   * `missing`은 출처 문서는 있으나 그 해시의 `SourceSnapshot`이 없는 참조다.
   */
  checkSnapshots(
    refs: SnapshotRef[]
  ): Promise<{ unknownSources: string[]; missing: SnapshotRef[] }>;
  /**
   * 끝난 실행의 수정안 버전(1번), 그 검증 시도, 비교한 스냅샷(`RunSnapshot`)을 한 번에 저장한다.
   * `fetched`는 AI에서 받아 해시를 확인한, BE에 없던 원문 스냅샷으로 `SourceSnapshot`이 된다.
   * 이 실행의 수정안 버전이 이미 있으면 아무것도 바꾸지 않는다.
   */
  storeProposal(
    output: ProposalOutput,
    fetched: SnapshotRef[]
  ): Promise<StoreProposalOutcome>;
  /** 수정안이 없는 실행 결과의 변경 보고서(와 출처 점검 내역)를 실행에 남긴다 */
  storeReport(
    id: string,
    reportText: string,
    sourceChecksJson: unknown
  ): Promise<boolean>;
  /** 끝난 실행의 산출물이 계약에 맞지 않으면 아무것도 저장하지 않고 실행 오류로 바꾼다 */
  failMaintenanceOutput(
    id: string,
    failure: { errorCode: string; errorMessage: string }
  ): Promise<boolean>;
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
  proposal(runId: string): Promise<HarnessProposalResult>;
  diff(runId: string): Promise<HarnessTextResult>;
  report(runId: string): Promise<HarnessTextResult>;
  sourceChecks(runId: string): Promise<HarnessSourceChecksResult>;
  snapshot(sha256: string): Promise<HarnessBytesResult>;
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
   *
   * 실행이 끝나면(DONE) 산출물도 저장한다(#388). 검증 통과·검증 실패면 수정안·diff·보고서를 받아
   * 수정안 버전으로, 그 밖의 결과면 변경 보고서만 실행에 남긴다. 산출물을 받지 못해 저장하지 못하면
   * `maintenance_harness_unavailable`로 알리고, 다음 호출이 이어서 받는다. 산출물이 계약이나 해시와
   * 맞지 않으면 아무것도 저장하지 않고 실행 오류로 바꾼다.
   */
  sync(runId: string): Promise<Result<MaintenanceRunState, SyncFailure>>;
}

/** 시작한 지 이만큼 지나야 AI가 모르는 실행을 잃어버린 것으로 본다. */
const startGraceMs = 60_000;

type Collected = "stored" | "unavailable" | { code: string; message: string };

const invalid = (code: string, message: string): Collected => ({
  code,
  message,
});

const sha256 = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex");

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

  /** 끝난 실행의 산출물을 받아 맞춰 보고 저장한다. 이미 저장했거나 끝나지 않았으면 아무것도 하지 않는다. */
  async function collectOutputs(
    state: MaintenanceRunState
  ): Promise<Result<MaintenanceRunState, SyncFailure>> {
    if (state.status !== "DONE" || state.outputsStored) return ok(state);
    const sourceChecks = await collectSourceChecks(state.id);
    const outcome = hasProposal(state.result)
      ? await collectProposal(state, sourceChecks)
      : await collectReport(state, sourceChecks);
    if (outcome === "unavailable")
      return fail("maintenance_harness_unavailable");
    if (outcome !== "stored") {
      logger.warn(
        { runId: state.id, code: outcome.code },
        "AI의 산출물이 계약과 맞지 않아 실행 오류로 남긴다"
      );
      await repository.failMaintenanceOutput(state.id, {
        errorCode: outcome.code,
        errorMessage: outcome.message,
      });
    }
    const latest = await repository.findMaintenance(state.id);
    return latest ? ok(latest) : fail("maintenance_run_not_found");
  }

  /**
   * 출처 점검 내역은 화면에만 쓰는 선택 산출물이다. 없거나(예전 하네스 포함) JSON이 아니거나 읽지
   * 못하면 null로 두고 실행 산출물 저장은 그대로 진행한다. 일시적 오류에 대비해 한 번만 다시 읽는다.
   * AI에 아예 닿지 못하면 필수 산출물(수정안·보고서)을 읽는 쪽이 실패해 다음 동기화로 미뤄진다.
   */
  async function collectSourceChecks(id: string): Promise<unknown> {
    let fetched = await harness.sourceChecks(id);
    if (!fetched.ok && fetched.failure === "unavailable") {
      fetched = await harness.sourceChecks(id);
    }
    if (fetched.ok) return fetched.json;
    if (fetched.failure !== "not_found") {
      logger.warn(
        { runId: id, failure: fetched.failure },
        "AI의 출처 점검 내역을 받지 못해 비워 둔다"
      );
    }
    return null;
  }

  async function collectReport(
    state: MaintenanceRunState,
    sourceChecksJson: unknown
  ): Promise<Collected> {
    const report = await harness.report(state.id);
    if (!report.ok) {
      return report.failure === "unavailable"
        ? "unavailable"
        : invalid("REPORT_MISSING", "AI에 변경 보고서가 없다");
    }
    return (await repository.storeReport(
      state.id,
      report.text,
      sourceChecksJson
    ))
      ? "stored"
      : invalid("REPORT_NOT_STORED", "변경 보고서를 저장하지 못했다");
  }

  async function collectProposal(
    state: MaintenanceRunState,
    sourceChecksJson: unknown
  ): Promise<Collected> {
    const id = state.id;
    const fetched = await harness.proposal(id);
    if (!fetched.ok) {
      if (fetched.failure === "unavailable") return "unavailable";
      return invalid(
        fetched.failure === "not_found"
          ? "PROPOSAL_MISSING"
          : "PROPOSAL_INVALID",
        fetched.failure === "not_found"
          ? "AI에 수정안(proposal.json)이 없다"
          : "AI의 수정안(proposal.json)이 계약에 맞지 않는다"
      );
    }
    const { proposal } = fetched;
    if (proposal.runId !== id || proposal.status !== state.result) {
      return invalid(
        "PROPOSAL_RUN_MISMATCH",
        "수정안의 실행 ID나 결과가 실행과 다르다"
      );
    }
    const sources = proposal.snapshots.map((snapshot) => snapshot.sourceId);
    if (new Set(sources).size !== sources.length) {
      return invalid(
        "PROPOSAL_INVALID",
        "수정안의 스냅샷에 같은 출처가 두 번 있다"
      );
    }

    const diff = await harness.diff(id);
    if (!diff.ok) {
      return diff.failure === "unavailable"
        ? "unavailable"
        : invalid("DIFF_MISSING", "AI에 수정안의 diff(patch.diff)가 없다");
    }
    const report = await harness.report(id);
    if (!report.ok) {
      return report.failure === "unavailable"
        ? "unavailable"
        : invalid("REPORT_MISSING", "AI에 변경 보고서가 없다");
    }
    const patchSha256 = sha256(diff.bytes);
    // 바뀐 파일이 없으면 proposal_hash가 null이고 diff도 비어 있어야 한다.
    if (patchSha256 !== (proposal.proposalHash ?? sha256(""))) {
      return invalid(
        "PROPOSAL_HASH_MISMATCH",
        "받은 diff의 SHA-256이 proposal.json의 수정안 해시와 다르다"
      );
    }

    const wanted = proposal.snapshots.flatMap(
      ({ sourceId, previousHash, newHash }) => [
        { sourceId, sha256: newHash },
        ...(previousHash ? [{ sourceId, sha256: previousHash }] : []),
      ]
    );
    const { unknownSources, missing } = await repository.checkSnapshots(wanted);
    if (unknownSources.length > 0) {
      return invalid(
        "SNAPSHOT_SOURCE_UNKNOWN",
        `BE에 없는 출처의 스냅샷이다: ${unknownSources.join(", ")}`
      );
    }
    const received: SnapshotRef[] = [];
    for (const ref of missing) {
      const snapshot = await harness.snapshot(ref.sha256);
      if (!snapshot.ok) {
        return snapshot.failure === "unavailable"
          ? "unavailable"
          : invalid(
              "SNAPSHOT_MISSING",
              `AI에 원문 스냅샷이 없다: ${ref.sourceId} ${ref.sha256}`
            );
      }
      if (sha256(snapshot.bytes) !== ref.sha256) {
        return invalid(
          "SNAPSHOT_HASH_MISMATCH",
          `받은 원문 스냅샷의 SHA-256이 요청한 해시와 다르다: ${ref.sourceId} ${ref.sha256}`
        );
      }
      received.push(ref);
    }

    // 승인 가능은 AI가 준 값만 쓴다. 수정안과 실행의 값이 다르면 더 낮은 쪽을 따라 BE가 참으로 바꾸지 않는다.
    const approvable =
      proposal.status === "VALIDATED" &&
      proposal.approvable &&
      state.approvable === true;
    if (approvable !== proposal.approvable) {
      logger.warn(
        { runId: id },
        "수정안과 실행의 approvable이 달라 승인 불가로 저장한다"
      );
    }
    const stored = await repository.storeProposal(
      {
        runId: id,
        baseCommit: proposal.baseCommit,
        proposalJson: proposal.raw,
        patchText: diff.text,
        patchSha256,
        reportText: report.text,
        reportSha256: sha256(report.bytes),
        approvable,
        snapshots: proposal.snapshots,
        validationAttempts: proposal.validationAttempts,
        sourceChecksJson,
      },
      received
    );
    if (stored === "base_commit_mismatch") {
      return invalid(
        "BASE_COMMIT_MISMATCH",
        "수정안의 기준 커밋이 실행의 기준 릴리스 커밋과 다르다"
      );
    }
    if (stored === "snapshot_unverified") {
      return invalid(
        "SNAPSHOT_UNVERIFIED",
        "원문 스냅샷을 확인하지 못해 수정안을 저장하지 못했다"
      );
    }
    return stored === "run_not_found"
      ? invalid("PROPOSAL_NOT_STORED", "실행이 없어 수정안을 저장하지 못했다")
      : "stored";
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
      if (isFinished(stored.status)) return collectOutputs(stored);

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
      return saved ? collectOutputs(saved) : fail("maintenance_run_not_found");
    },
  };
}
