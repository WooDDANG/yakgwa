import { z } from "zod";

// AI의 변경 보고서(contracts/maintenance-report.schema.json). 저장 칸에는 받은 글자를 그대로 둔다.
const text = z.string().min(1);

const maintenanceReport = z
  .object({
    run_id: text,
    title: text,
    summary: text,
    changes: z.array(
      z.object({
        id: text,
        previous: z.string().nullable(),
        current: z.string().nullable(),
        status: z.string(),
        route: z.string(),
        reason: z.string().nullable(),
      })
    ),
    human_checks: z.array(z.string()),
    next_step: text,
  })
  .transform(({ title, summary, changes, human_checks, next_step }) => ({
    title,
    summary,
    changes,
    humanChecks: human_checks,
    nextStep: next_step,
  }));

export type MaintenanceReport = z.output<typeof maintenanceReport>;

/** 계약에 맞는 JSON이면 객체, 아니면(예전 Markdown 보고서 등) null */
export function parseMaintenanceReport(
  stored: string | null
): MaintenanceReport | null {
  if (stored === null) return null;
  try {
    return maintenanceReport.safeParse(JSON.parse(stored)).data ?? null;
  } catch {
    return null;
  }
}
