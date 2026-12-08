import { z } from "zod";

/** 공개 헬스체크 응답. Express가 요청을 받는지만 알린다. */
export const healthResult = z.object({ status: z.literal("ok") });

export type HealthResponse = z.infer<typeof healthResult>;
