import { validationKinds } from "../entity/maintenance-run.js";
import type {
  MaintenanceRunDetail,
  MaintenanceRunSummary,
  ProposalValidationView,
  StoredMaintenanceRun,
} from "../entity/maintenance-run-view.js";
import type { HarnessBytesResult } from "../clients/maintenance-harness.js";
import { summarizeProposal } from "./proposal-summary.js";
import {
  describeSourceChecks,
  summarizeSourceChecks,
} from "./source-check-summary.js";
import type { MaintenanceSnapshotStore } from "./maintenance-snapshot-store.js";
import { fail, ok, type Result } from "./result.js";

/** 시연 화면에 보여 줄 실행을 읽는 저장 동작. 읽기만 하며 잠금이나 AI와 무관하다. */
export interface MaintenanceRunViewRepository {
  /** 시작 시각이 최근인 순서로 최대 `limit`개 */
  listRecent(limit: number): Promise<MaintenanceRunSummary[]>;
  find(id: string): Promise<StoredMaintenanceRun | null>;
}

/** 목록이 돌려주는 최대 실행 수 */
export const recentRunLimit = 50;

/** AI의 원문 스냅샷 읽기(`GET /snapshots/{sha256}`, #186). 읽기 전용이다. */
export type SnapshotReader = (sha256: string) => Promise<HarnessBytesResult>;

export type RunSnapshotFailure =
  | "maintenance_run_not_found"
  | "maintenance_snapshot_not_found"
  | "maintenance_harness_unavailable";

export interface MaintenanceRunViews {
  list(): Promise<MaintenanceRunSummary[]>;
  get(
    id: string
  ): Promise<Result<MaintenanceRunDetail, "maintenance_run_not_found">>;
  /** 실행이 근거로 삼은 원문 스냅샷의 본문. 그 실행의 근거에 없는 해시는 내주지 않는다. */
  snapshot(
    id: string,
    sha256: string
  ): Promise<Result<Uint8Array, RunSnapshotFailure>>;
}

/** 시작 시각, 종류 순서(기준 검증 → 코드 수정 → 샌드박스 → 독립 정답), 시도 순번 순서 */
function compareAttempts(a: ProposalValidationView, b: ProposalValidationView) {
  return (
    a.startedAt.getTime() - b.startedAt.getTime() ||
    validationKinds.indexOf(a.kind) - validationKinds.indexOf(b.kind) ||
    (a.attempt ?? 0) - (b.attempt ?? 0)
  );
}

function toDetail({
  sourceChecksJson,
  sourceDocuments,
  ...run
}: StoredMaintenanceRun): MaintenanceRunDetail {
  const sourceChecks = summarizeSourceChecks(
    sourceChecksJson,
    run.snapshots,
    sourceDocuments
  );
  return {
    ...run,
    sourceChecks,
    sourceChecksOverview: describeSourceChecks(sourceChecks),
    proposals: run.proposals.map(({ proposalJson, ...proposal }) => ({
      ...proposal,
      validationAttempts: proposal.validationAttempts.toSorted(compareAttempts),
      summary: summarizeProposal(
        proposalJson,
        proposal.approvable,
        run.snapshots
      ),
    })),
  };
}

export function createMaintenanceRunViews(
  repository: MaintenanceRunViewRepository,
  readSnapshot: SnapshotReader = async () => ({
    ok: false,
    failure: "unavailable",
  }),
  /** BE에 보관한 원문. 있으면 AI보다 먼저 읽는다(보관하지 않은 예전 실행은 AI로 묻는다). */
  snapshotStore?: Pick<MaintenanceSnapshotStore, "find">
): MaintenanceRunViews {
  async function get(id: string) {
    const run = await repository.find(id);
    return run ? ok(toDetail(run)) : fail("maintenance_run_not_found");
  }
  return {
    async list() {
      return repository.listRecent(recentRunLimit);
    },
    get,
    async snapshot(id, sha256) {
      const found = await get(id);
      if (!found.ok) return found;
      const { snapshots, proposals } = found.value;
      const allowed =
        snapshots.some((snapshot) => snapshot.sha256 === sha256) ||
        // 점검 내역이 가리킨 해시는 BE에 저장된 그 출처의 스냅샷일 때만(버전 번호가 있을 때만) 연다.
        found.value.sourceChecks.some(({ previousVersion, currentVersion }) =>
          [previousVersion, currentVersion].some(
            (version) => version?.number != null && version.sha256 === sha256
          )
        ) ||
        proposals.some(({ summary }) =>
          summary.evidence.some((item) => item.snapshotSha256 === sha256)
        );
      if (!allowed) return fail("maintenance_snapshot_not_found");
      const stored = await snapshotStore?.find(sha256);
      if (stored) return ok(stored);
      const read = await readSnapshot(sha256);
      if (read.ok) return ok(read.bytes);
      return fail(
        read.failure === "not_found"
          ? "maintenance_snapshot_not_found"
          : "maintenance_harness_unavailable"
      );
    },
  };
}
