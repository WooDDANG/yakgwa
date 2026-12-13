import { createHash } from "node:crypto";
import type { Logger } from "../config/logger.js";
import type { HarnessRuns } from "../clients/maintenance-harness.js";
import type {
  MaintenanceRunState,
  SnapshotRef,
} from "../entity/maintenance-run.js";
import { hasProposal } from "../entity/maintenance-run.js";
import type {
  MaintenanceRunRepository,
  SyncFailure,
} from "./maintenance-run.js";
import { fail, ok, type Result } from "./result.js";
import { collectSnapshotHashes } from "./maintenance-snapshot-store.js";

type Collected = "stored" | "unavailable" | { code: string; message: string };

const invalid = (code: string, message: string): Collected => ({
  code,
  message,
});

const sha256 = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex");

export function createMaintenanceOutputCollector({
  repository,
  harness,
  logger,
  archiveSnapshots,
}: {
  repository: MaintenanceRunRepository;
  harness: HarnessRuns;
  logger: Logger;
  /** 저장한 실행이 쓴 원문 스냅샷을 보관한다. 없으면 보관하지 않는다. */
  archiveSnapshots?: (runId: string, hashes: string[]) => Promise<void>;
}) {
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
    const stored = await repository.storeReport(
      state.id,
      report.text,
      sourceChecksJson
    );
    if (!stored)
      return invalid("REPORT_NOT_STORED", "변경 보고서를 저장하지 못했다");
    await archiveSnapshots?.(state.id, collectSnapshotHashes(sourceChecksJson));
    return "stored";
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
    if (stored === "run_not_found")
      return invalid(
        "PROPOSAL_NOT_STORED",
        "실행이 없어 수정안을 저장하지 못했다"
      );
    await archiveSnapshots?.(
      id,
      collectSnapshotHashes(sourceChecksJson, proposal.raw)
    );
    return "stored";
  }

  /** 끝난 실행의 산출물을 받아 맞춰 보고 저장한다. 이미 저장했거나 끝나지 않았으면 아무것도 하지 않는다. */
  return async function collectOutputs(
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
  };
}
