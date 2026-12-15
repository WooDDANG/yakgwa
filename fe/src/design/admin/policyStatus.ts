import type { PolicyStatus } from "./adminData";
export function policyTone(status: PolicyStatus) {
  return status === "review" || status === "rejected"
    ? "coral"
    : status === "applied" || status === "approved"
      ? "blue"
      : "navy";
}
