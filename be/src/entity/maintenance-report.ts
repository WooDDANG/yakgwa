import { z } from "zod";

// AI의 변경 보고서(contracts/maintenance-report.schema.json). 저장 칸에는 받은 글자를 그대로 둔다.
const text = z.string().min(1);

// 예전 보고서의 판단 문구를 지금 표시("수정 필요"·"검토 필요")로 읽는다. 저장한 글자는 바꾸지 않는다
const renamed = (value: string) =>
  value
    .replaceAll("미검증", "수정 필요")
    .replaceAll("사람 확인 필요", "검토 필요");

const statusLabel = (status: string, route: string) =>
  status === "사람 확인 필요" && route === "코드 수정 필요"
    ? "수정 필요"
    : renamed(status);

const logicTypeName = z.object({
  id: z.string().nullable(),
  name_ko: z.string().nullable(),
});

const logicType = logicTypeName
  .extend({
    reason: z.string().nullable(),
    chosen_by: z.enum(["AI", "MAPPING"]),
    mapped: z.array(logicTypeName),
    mismatch: z.boolean(),
  })
  .transform(({ id, name_ko, chosen_by, mapped, ...rest }) => ({
    id,
    nameKo: name_ko,
    chosenBy: chosen_by,
    mapped: mapped.map((type) => ({ id: type.id, nameKo: type.name_ko })),
    ...rest,
  }));

const policyDiff = z.array(
  z.object({
    file: text,
    id: text,
    kind: z.enum(["ADDED", "REMOVED", "MODIFIED"]),
    fields: z.array(
      z.object({ path: z.string(), before: z.unknown(), after: z.unknown() })
    ),
  })
);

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
        // 예전 보고서에는 없다
        logic_type: logicType.nullable().default(null),
      })
    ),
    policy_diff: policyDiff.nullable().default(null),
    human_checks: z.array(z.string()),
    next_step: text,
  })
  .transform((report) => ({
    title: renamed(report.title),
    summary: renamed(report.summary),
    changes: report.changes.map(({ logic_type, ...change }) => ({
      ...change,
      status: statusLabel(change.status, change.route),
      logicType: logic_type,
    })),
    policyDiff: report.policy_diff,
    humanChecks: report.human_checks.map(renamed),
    nextStep: report.next_step,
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

/** 변경 목록으로 정하는 실행 배지. 검토할 것이 하나라도 있으면 수정할 것보다 앞선다. */
export function reviewStateOf(
  report: MaintenanceReport | null
): "FIX" | "REVIEW" | null {
  const statuses = report?.changes.map((change) => change.status) ?? [];
  if (statuses.includes("검토 필요")) return "REVIEW";
  return statuses.includes("수정 필요") ? "FIX" : null;
}
