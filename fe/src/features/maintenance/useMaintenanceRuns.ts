import { isInProgress, pollIntervalMs } from "./format";
import type { MaintenanceRunDetail, MaintenanceRunList } from "./types";
import { usePolledGet } from "./usePolledGet";

const anyInProgress = ({ runs }: MaintenanceRunList) => runs.some(isInProgress);
const inProgress = (run: MaintenanceRunDetail) => isInProgress(run);

/** 최근 유지보수 실행 목록. 진행 중인 실행이 있는 동안 다시 읽는다. */
export function useMaintenanceRuns() {
  return usePolledGet<MaintenanceRunList>(
    "/maintenance-runs",
    anyInProgress,
    pollIntervalMs
  );
}

/** 유지보수 실행 하나. 끝나기 전에는 단계가 늘어나도록 다시 읽는다. */
export function useMaintenanceRun(runId: string) {
  return usePolledGet<MaintenanceRunDetail>(
    `/maintenance-runs/${encodeURIComponent(runId)}`,
    inProgress,
    pollIntervalMs
  );
}
