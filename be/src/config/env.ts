import { z } from "zod";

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
    ASSESSMENT_SESSION_SECRET: z.string().min(32).optional(),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
    AI_SERVICE_URL: z.url({ protocol: /^https?$/, hostname: /.+/ }),
    AI_INTERNAL_TOKEN: z.string().regex(/^[!-~](?:[ -~]*[!-~])?$/),
  })
  .superRefine((config, context) => {
    if (config.NODE_ENV === "production" && !config.ASSESSMENT_SESSION_SECRET) {
      context.addIssue({
        code: "custom",
        path: ["ASSESSMENT_SESSION_SECRET"],
        message: "운영 환경에 세션 서명 키를 설정하세요.",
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
