import { createHash } from "node:crypto";

/** 키 순서와 무관하게 같은 내용이면 같은 문자열이 되도록 직렬화한다. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export const contentSha256 = (value: unknown) =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");
