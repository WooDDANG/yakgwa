import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { promisify } from "node:util";

const POLICY_ROOT = "data/policies";
/** 정책 원본이 아닌 설명 파일. 커밋에서 읽을 때 건너뛴다. */
const ignored = /(^|\/)(\.gitkeep|[^/]*\.md)$/;

const run = promisify(execFile);

/**
 * 작업 트리가 아니라 지정한 커밋에서 `data/policies/` 파일을 읽는다.
 * `directory`는 저장소 안의 아무 경로나 된다.
 */
export async function readPolicyFilesAtCommit(
  directory: string,
  revision: string
) {
  const git = async (cwd: string, ...args: string[]) =>
    (await run("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 })).stdout;
  const repoRoot = (
    await git(directory, "rev-parse", "--show-toplevel")
  ).trim();
  const commitSha = (
    await git(repoRoot, "rev-parse", "--verify", `${revision}^{commit}`)
  ).trim();
  const listed = await git(
    repoRoot,
    "ls-tree",
    "-r",
    "-z",
    "--name-only",
    commitSha,
    "--",
    POLICY_ROOT
  );
  const files = new Map<string, string>();
  for (const path of listed.split("\0").filter(Boolean)) {
    const relativePath = path.slice(POLICY_ROOT.length + 1);
    if (ignored.test(relativePath)) continue;
    files.set(
      relativePath,
      await git(repoRoot, "show", `${commitSha}:${path}`)
    );
  }
  return { commitSha, files };
}

/**
 * 폴더(`data/policies/`와 같은 구조)에서 정책 원본 파일을 읽는다. 커밋에서 읽을 때와 같은 파일을
 * 건너뛴다. 격리 판정 실행(#323)이 저장소 사본의 정책 원본을 읽을 때 쓴다.
 */
export async function readPolicyFilesFromDirectory(root: string) {
  const files = new Map<string, string>();
  for (const entry of await readdir(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const key = relative(root, path).split(sep).join("/");
    if (ignored.test(key)) continue;
    files.set(key, await readFile(path, "utf8"));
  }
  return files;
}
