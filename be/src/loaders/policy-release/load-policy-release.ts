import type {
  PolicyReleaseTarget,
  StorePolicyRelease,
} from "../../entity/policy-source.js";
import { parsePolicyFiles } from "./policy-files.js";

export async function loadPolicyRelease(
  store: StorePolicyRelease,
  {
    commitSha,
    files,
    ...target
  }: {
    commitSha: string;
    files: ReadonlyMap<string, string>;
  } & PolicyReleaseTarget
) {
  return store({ commitSha, policy: parsePolicyFiles(files), ...target });
}
