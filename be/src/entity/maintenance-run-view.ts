import type {
  MaintenanceEvent,
  MaintenanceInputKind,
  MaintenanceResult,
  MaintenanceStage,
  MaintenanceStatus,
  MaintenanceTarget,
} from "./maintenance-run.js";

/**
 * 누구나 읽는 시연 화면에 보여 주는 유지보수 실행의 상태(#400). 시작한 관리자·승인 가능 표시처럼
 * 관리자 화면에 속한 값은 싣지 않는다.
 */
export interface MaintenanceRunSummary {
  id: string;
  status: MaintenanceStatus;
  result: MaintenanceResult | null;
  inputKind: MaintenanceInputKind | null;
  target: MaintenanceTarget | null;
  errorMessage: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  eventCount: number;
  /** 가장 나중에 남은 단계 이벤트의 단계. 이벤트가 없으면 null이다. */
  latestStage: MaintenanceStage | null;
}

export interface MaintenanceRunDetail extends MaintenanceRunSummary {
  /** 오래된 것부터 */
  events: (MaintenanceEvent & { seq: number })[];
}
