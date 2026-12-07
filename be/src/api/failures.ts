import { z } from "zod";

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
  invalid_request: {
    status: 400,
    code: "INVALID_REQUEST",
    description: "압축 해제처럼 본문을 읽지 못했습니다.",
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
  policy_release_unavailable: {
    status: 503,
    code: "POLICY_RELEASE_UNAVAILABLE",
    description: "활성 정책 버전을 사용할 수 없습니다.",
  },
  assessment_history_unavailable: {
    status: 503,
    code: "ASSESSMENT_HISTORY_UNAVAILABLE",
    description: "조회 기록 저장소를 사용할 수 없습니다.",
  },
} as const satisfies Record<string, FailureSpec>;

export type FailureName = keyof typeof failures;
export type FailureIssue = z.infer<typeof issue>;

/** 실패 이름에 대응하는 HTTP 상태와 오류 본문 */
export function failureResponse(name: FailureName, issues?: FailureIssue[]) {
  const spec: FailureSpec = failures[name];
  return {
    status: spec.status,
    body:
      spec.issues && issues ? { code: spec.code, issues } : { code: spec.code },
  };
}

function failureSchema(spec: FailureSpec) {
  const code = z.literal(spec.code);
  return spec.issues
    ? z.strictObject({ code, issues: z.array(issue).optional() })
    : z.strictObject({ code });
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
