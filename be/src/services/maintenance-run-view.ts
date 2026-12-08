import type {
  MaintenanceRunDetail,
  MaintenanceRunSummary,
} from "../entity/maintenance-run-view.js";
import { fail, ok, type Result } from "./result.js";

/** 시연 화면에 보여 줄 실행을 읽는 저장 동작. 읽기만 하며 잠금이나 AI와 무관하다. */
export interface MaintenanceRunViewRepository {
  /** 시작 시각이 최근인 순서로 최대 `limit`개 */
  listRecent(limit: number): Promise<MaintenanceRunSummary[]>;
  find(id: string): Promise<MaintenanceRunDetail | null>;
}

/** 목록이 돌려주는 최대 실행 수 */
export const recentRunLimit = 50;

export interface MaintenanceRunViews {
  list(): Promise<MaintenanceRunSummary[]>;
  get(
    id: string
  ): Promise<Result<MaintenanceRunDetail, "maintenance_run_not_found">>;
}

export function createMaintenanceRunViews(
  repository: MaintenanceRunViewRepository
): MaintenanceRunViews {
  return {
    async list() {
      return repository.listRecent(recentRunLimit);
    },
    async get(id) {
      const run = await repository.find(id);
      return run ? ok(run) : fail("maintenance_run_not_found");
    },
  };
}
