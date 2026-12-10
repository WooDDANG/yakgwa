import { Router } from "express";
import type { CurrentPolicySnapshot } from "../../entity/current-policy.js";
import { requireInternalToken } from "../../middlewares/internal-token.js";
import { fail, ok } from "../../services/result.js";
import type { FailureName } from "../failures.js";
import { resultSender } from "../result-response.js";

export const currentPolicyFailures = [
  "current_policy_unavailable",
] as const satisfies readonly FailureName[];
const send = resultSender(currentPolicyFailures);

export interface CurrentPolicyReader {
  load: () => Promise<CurrentPolicySnapshot | null>;
}

/** AI가 변경안의 기준으로 삼는 현재 정책을 읽기만 하는 내부 경로(#500) */
export function createCurrentPolicyRouter(
  internalToken: string,
  policy: CurrentPolicyReader
) {
  const router = Router();
  router.get(
    "/internal/current-policy",
    requireInternalToken(internalToken),
    async (_request, response) => {
      const snapshot = await policy.load();
      send<CurrentPolicySnapshot>(
        response,
        snapshot ? ok(snapshot) : fail("current_policy_unavailable")
      );
    }
  );
  return router;
}
