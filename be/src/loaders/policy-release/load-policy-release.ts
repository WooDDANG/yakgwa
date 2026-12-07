import type { StorePolicyRelease } from "../../entity/policy-source.js";
import { parsePolicyFiles } from "./policy-files.js";

export async function loadPolicyRelease(
  store: StorePolicyRelease,
  {
    commitSha,
    files,
    environment,
  }: {
    commitSha: string;
    files: ReadonlyMap<string, string>;
    environment: string;
  }
) {
  return store({ commitSha, environment, policy: parsePolicyFiles(files) });
}
