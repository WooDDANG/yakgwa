import { z } from "zod";

// 서명 키·내부 토큰처럼 추측하면 안 되는 비밀값의 최소 길이
const minimumSecretLength = 32;
// .env.example의 예시 내부 토큰. AI 하네스와 같이 운영에서는 그대로 쓰지 못하게 한다.
const exampleInternalToken = "replace-with-local-shared-secret";

const environmentSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    BE_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    SERVICE_ENVIRONMENT: z.string().trim().min(1).default("demo"),
    POLICY_COMMIT_SHA: z
      .string()
      .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
      .optional(),
    DATABASE_URL: z.url({ protocol: /^mysql$/, hostname: /.+/ }),
    DEBUG_DATABASE_URL: z
      .url({ protocol: /^mysql$/, hostname: /.+/ })
      .optional()
      .catch(undefined),
    ASSESSMENT_SESSION_SECRET: z.string().min(minimumSecretLength).optional(),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    AI_SERVICE_URL: z.url({ protocol: /^https?$/, hostname: /.+/ }),
    AI_INTERNAL_TOKEN: z.string().regex(/^[!-~](?:[ -~]*[!-~])?$/),
  })
  .superRefine((config, context) => {
    if (config.NODE_ENV !== "production") return;
    if (!config.ASSESSMENT_SESSION_SECRET) {
      context.addIssue({
        code: "custom",
        path: ["ASSESSMENT_SESSION_SECRET"],
        message: "운영 환경에 세션 서명 키를 설정하세요.",
      });
    }
    // 운영 세션 쿠키는 secure라서 HTTPS를 종료하는 프록시를 신뢰해야 발급된다.
    if (config.TRUST_PROXY_HOPS < 1) {
      context.addIssue({
        code: "custom",
        path: ["TRUST_PROXY_HOPS"],
        message: "운영 환경에 신뢰할 프록시 홉 수를 1 이상으로 설정하세요.",
      });
    }
    if (
      config.AI_INTERNAL_TOKEN.length < minimumSecretLength ||
      config.AI_INTERNAL_TOKEN === exampleInternalToken
    ) {
      context.addIssue({
        code: "custom",
        path: ["AI_INTERNAL_TOKEN"],
        message:
          "운영 환경의 내부 토큰은 예시 값이 아닌 32자 이상의 값이어야 합니다.",
      });
    }
  });

export type ServerConfig = z.infer<typeof environmentSchema>;

export function readConfig(environment: NodeJS.ProcessEnv): ServerConfig {
  const result = environmentSchema.safeParse(environment);
  if (!result.success) {
    const names = result.error.issues.map((issue) => issue.path.join("."));
    throw new Error(`BE 환경변수를 확인하세요 (${names.join(", ")})`);
  }
  return result.data;
}
