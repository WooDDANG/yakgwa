import { z } from "zod";
import type { FailureDetail } from "../services/result.js";

const issue = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
});

interface FailureSpec {
  status: number;
  code: string;
  description: string;
  /** 오류 본문에 요청 검증 오류의 필드별 상세(issues)를 선택적으로 싣는다. */
  issues?: true;
  /** 오류 본문에 함께 싣는 상세 값. Service가 실패와 함께 돌려준 값이다. */
  detail?: Record<string, z.ZodString>;
}

/**
 * 실패 결과 표. 실패 이름마다 HTTP 상태, 오류 본문, OpenAPI 응답 설명을 한곳에서 정한다.
 * Service는 HTTP를 모르고 실패 이름만 반환하며, 라우트와 OpenAPI가 이 표를 함께 읽는다.
 */
export const failures = {
  invalid_assessment_request: {
    status: 400,
    code: "INVALID_ASSESSMENT_REQUEST",
    description: "요청 형식이 잘못되었습니다.",
    issues: true,
  },
  unsupported_medication: {
    status: 400,
    code: "UNSUPPORTED_MEDICATION",
    description: "판정을 지원하지 않는 품목입니다.",
  },
  invalid_search_query: {
    status: 400,
    code: "INVALID_SEARCH_QUERY",
    description: "검색어 형식이 잘못되었습니다.",
  },
  invalid_medication_id: {
    status: 400,
    code: "INVALID_MEDICATION_ID",
    description: "품목 ID 형식이 잘못되었습니다.",
  },
  invalid_history_query: {
    status: 400,
    code: "INVALID_HISTORY_QUERY",
    description: "페이지 요청 형식이 잘못되었습니다.",
  },
  medication_not_found: {
    status: 404,
    code: "MEDICATION_NOT_FOUND",
    description: "품목을 찾을 수 없습니다.",
  },
  judgement_session_expired: {
    status: 409,
    code: "JUDGEMENT_SESSION_EXPIRED",
    description:
      "판정 세션이 만료됐거나 없습니다. sessionId 없이 다시 판정하면 새 판정 세션이 시작됩니다.",
  },
  policy_version_changed: {
    status: 409,
    code: "POLICY_VERSION_CHANGED",
    description:
      "판정 세션이 고정한 정책 버전이 더는 활성이 아닙니다. sessionId 없이 다시 판정하면 활성 정책 버전으로 새 판정 세션이 시작됩니다.",
    detail: {
      activePolicyVersion: z.string().meta({
        description: "지금 활성인 정책 버전",
      }),
    },
  },
  history_not_found: {
    status: 404,
    code: "HISTORY_NOT_FOUND",
    description: "조회 기록을 찾을 수 없습니다.",
  },
  policy_release_unavailable: {
    status: 503,
    code: "POLICY_RELEASE_UNAVAILABLE",
    description: "활성 정책 버전을 사용할 수 없습니다.",
  },
  judgement_session_unavailable: {
    status: 503,
    code: "JUDGEMENT_SESSION_UNAVAILABLE",
    description: "판정 세션 저장소를 사용할 수 없습니다.",
  },
  assessment_history_unavailable: {
    status: 503,
    code: "ASSESSMENT_HISTORY_UNAVAILABLE",
    description: "조회 기록 저장소를 사용할 수 없습니다.",
  },
  invalid_maintenance_notification: {
    status: 400,
    code: "INVALID_MAINTENANCE_NOTIFICATION",
    description: "유지보수 실행 알림 형식이 잘못되었습니다.",
    issues: true,
  },
  maintenance_run_not_found: {
    status: 404,
    code: "MAINTENANCE_RUN_NOT_FOUND",
    description: "유지보수 실행을 찾을 수 없습니다.",
  },
  maintenance_snapshot_not_found: {
    status: 404,
    code: "MAINTENANCE_SNAPSHOT_NOT_FOUND",
    description: "그 유지보수 실행의 근거 원문 스냅샷을 찾을 수 없습니다.",
  },
  maintenance_in_progress: {
    status: 409,
    code: "MAINTENANCE_IN_PROGRESS",
    description:
      "다른 유지보수 실행이나 반영 작업이 진행 중입니다. 유지보수 실행과 반영 작업은 합쳐 한 건만 진행합니다.",
  },
  maintenance_conflict: {
    status: 409,
    code: "MAINTENANCE_CONFLICT",
    description:
      "AI 하네스가 이미 다른 실행을 진행 중이거나 같은 실행 ID가 있습니다.",
    detail: {
      reason: z.string().meta({ description: "AI 하네스가 알려 준 이유" }),
    },
  },
  maintenance_rejected: {
    status: 422,
    code: "MAINTENANCE_REJECTED",
    description: "AI 하네스가 실행 요청을 받지 않았습니다.",
    detail: {
      reason: z.string().meta({ description: "AI 하네스가 알려 준 이유" }),
    },
  },
  maintenance_harness_unavailable: {
    status: 503,
    code: "MAINTENANCE_HARNESS_UNAVAILABLE",
    description: "AI 유지보수 하네스를 사용할 수 없습니다.",
  },
  // 아래는 어느 경로에서든 날 수 있는 공통 실패다.
  invalid_request: {
    status: 400,
    code: "INVALID_REQUEST",
    description:
      "요청 중단·잘못된 압축 본문처럼 본문을 읽지 못했습니다. 상태는 body-parser가 정한 4xx를 그대로 쓰며, 대부분 400입니다.",
  },
  payload_too_large: {
    status: 413,
    code: "PAYLOAD_TOO_LARGE",
    description: "요청 본문이 16 KB를 초과합니다.",
  },
  unsupported_media_type: {
    status: 415,
    code: "UNSUPPORTED_MEDIA_TYPE",
    description: "지원하지 않는 문자셋 또는 본문 인코딩입니다.",
  },
  not_found: {
    status: 404,
    code: "NOT_FOUND",
    description: "정의되지 않은 경로입니다.",
  },
  unauthorized: {
    status: 401,
    code: "UNAUTHORIZED",
    description: "내부 API 토큰이 없거나 틀렸습니다.",
  },
  internal_error: {
    status: 500,
    code: "INTERNAL_ERROR",
    description:
      "처리되지 않은 서버 오류입니다. 스택과 내부 메시지는 싣지 않습니다.",
  },
} as const satisfies Record<string, FailureSpec>;

export type FailureName = keyof typeof failures;
export type FailureIssue = z.infer<typeof issue>;

/** 실패 이름에 대응하는 HTTP 상태와 오류 본문 */
export function failureResponse(
  name: FailureName,
  issues?: FailureIssue[],
  detail?: FailureDetail
) {
  const spec: FailureSpec = failures[name];
  // 실패 결과 표가 정한 상세 필드만 싣는다.
  const details = Object.fromEntries(
    Object.keys(spec.detail ?? {}).flatMap((key) =>
      detail?.[key] === undefined ? [] : [[key, detail[key]]]
    )
  );
  return {
    status: spec.status,
    body: {
      code: spec.code,
      ...(spec.issues && issues && { issues }),
      ...details,
    },
  };
}

function failureSchema(spec: FailureSpec) {
  const code = z.literal(spec.code);
  if (spec.issues)
    return z.strictObject({ code, issues: z.array(issue).optional() });
  return z.strictObject({ code, ...spec.detail });
}

/** 경로가 낼 수 있는 실패들을 상태별 OpenAPI 응답으로 묶는다. */
export function failureResponses(names: readonly FailureName[]) {
  const byStatus = new Map<number, FailureSpec[]>();
  for (const name of names) {
    const spec: FailureSpec = failures[name];
    byStatus.set(spec.status, [...(byStatus.get(spec.status) ?? []), spec]);
  }
  return Object.fromEntries(
    [...byStatus].map(([status, specs]) => {
      const [first, second, ...rest] = specs.map(failureSchema);
      return [
        status,
        {
          description: specs.map(({ description }) => description).join(" "),
          content: {
            "application/json": {
              schema: second ? z.union([first!, second, ...rest]) : first!,
            },
          },
        },
      ];
    })
  );
}
