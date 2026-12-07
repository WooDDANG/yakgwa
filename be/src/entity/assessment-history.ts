import { z } from "zod";

export const historyPosition = z.object({
  historyId: z.uuid(),
  assessedAt: z.iso.datetime(),
});

export type HistoryPosition = z.output<typeof historyPosition>;

type SnapshotJson =
  | string
  | number
  | boolean
  | null
  | readonly SnapshotJson[]
  | { readonly [key: string]: SnapshotJson | undefined };

export interface AssessmentRecordInput {
  sessionId: string;
  userId?: string | null;
  origin: string;
  destination: string;
  policyReleaseId: string;
  traceId: string;
  input: SnapshotJson;
  result: SnapshotJson;
  evidence: SnapshotJson;
}

export interface AssessmentRecord extends AssessmentRecordInput {
  id: string;
  userId: string | null;
  assessedAt: Date;
  deletedAt: Date | null;
}

export interface DebugTrace {
  startedAt: Date;
  durationMs: number;
  outcome: string;
  events: readonly {
    stage: string;
    occurredAt: Date;
    durationMs: number;
    errorCode?: string | null;
  }[];
}

export interface DebugTraceRecord extends Omit<DebugTrace, "events"> {
  traceId: string;
  policyReleaseId: string;
}

export interface DebugTraceDetail extends DebugTraceRecord {
  events: (DebugTrace["events"][number] & { id: string; traceId: string })[];
}
