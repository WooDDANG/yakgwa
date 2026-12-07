import { z } from "zod";

/** 공개 헬스체크 응답. Express가 요청을 받는지만 알린다. */
export const healthResult = z.object({ status: z.literal("ok") });

const connectionStatus = z.enum(["ok", "unavailable"]);

/** 내부 점검 응답: 의존 서비스별 연결 상태 */
export const connectionHealthResult = z.object({
  mysql: connectionStatus,
  harness: connectionStatus,
});

/** 내부 정책 버전 점검 응답 */
export const policyReleaseHealthResult = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ready"),
    releaseId: z.string(),
    policyCommitSha: z.string(),
  }),
  z.object({
    status: z.enum([
      "not_configured",
      "no_active_release",
      "mismatch",
      "unavailable",
    ]),
  }),
]);

export type HealthResponse = z.infer<typeof healthResult>;
export type ConnectionHealthResponse = z.infer<typeof connectionHealthResult>;
export type PolicyReleaseHealthResponse = z.infer<
  typeof policyReleaseHealthResult
>;
