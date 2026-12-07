// 계약 생성물(.gitattributes의 `merge=yakgwa-contracts`) 충돌을 사람이 풀지 않고 다시 생성해 푼다.
//
// - `node scripts/merge-contracts.mjs %O %A %B %P`: git merge driver. 병합 중에는 작업 트리에
//   병합된 원본(BE Zod 정의 등)이 아직 없으므로 여기서 생성하지 않는다. 우리 쪽(%A)을 그대로 두어
//   충돌 없이 끝내고, 다시 생성해야 한다는 표시를 `.git` 안에 남긴다.
// - `--regenerate`(`pre-commit` 훅): 표시가 있으면 `pnpm run contracts:generate`로 생성물을
//   다시 만들어 스테이징하고 표시를 지운다. 다른 파일 충돌을 풀고 병합을 마치는 커밋에 담긴다.
// - `--before-merge-commit`(`pre-merge-commit` 훅): 충돌 없이 끝난 `git merge`가 병합 커밋을
//   만들기 직전에 같은 일을 한다. 생성이 실패하면 병합 커밋을 만들지 않는다. git은 이 훅에서
//   스테이징한 내용을 병합 커밋에 담지 않으므로 고칠 일이 남았다는 표시를 남긴다.
// - `--after-merge`(`post-merge` 훅): 그 표시가 있으면 스테이징한 생성물로 방금 만든 병합 커밋을
//   고친다(`git commit --amend`).
//
// 표시가 없으면 어느 모드도 아무것도 하지 않는다. `YAKGWA_CONTRACTS_GENERATE`로 생성 명령을
// 바꿀 수 있다(시험용).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const DRIVER_NAME = "yakgwa-contracts";
const REGENERATE_MARKER = "yakgwa-contracts-regenerate";
const AMEND_MARKER = "yakgwa-contracts-amend";
const DEFAULT_GENERATE = "pnpm run contracts:generate";

function runGit(args, options = {}) {
  const res = spawnSync("git", args, {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    ...options,
  });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} 실패: ${res.stderr.trim()}`);
  }
  return res.stdout;
}

function gitPath(name) {
  // worktree마다 따로 두도록 git-path로 찾는다.
  return path.resolve(runGit(["rev-parse", "--git-path", name]).trim());
}

/** 인덱스와 작업 트리에 있는 파일 중 계약 생성물 merge driver가 붙은 경로 */
function generatedPaths() {
  const tracked = runGit(["ls-files", "-z"]).split("\0");
  const untracked = runGit([
    "ls-files",
    "-z",
    "--others",
    "--exclude-standard",
  ]).split("\0");
  const candidates = [...new Set([...tracked, ...untracked])].filter(Boolean);
  if (candidates.length === 0) return [];
  const out = runGit(["check-attr", "-z", "--stdin", "merge"], {
    input: candidates.join("\0") + "\0",
  });
  // 출력: <경로>\0merge\0<값>\0 반복
  const fields = out.split("\0");
  const paths = [];
  for (let i = 0; i + 2 < fields.length; i += 3) {
    if (fields[i + 2] === DRIVER_NAME) paths.push(fields[i]);
  }
  return paths.sort();
}

function recordConflict(file) {
  const marker = gitPath(REGENERATE_MARKER);
  const lines = fs.existsSync(marker)
    ? fs.readFileSync(marker, "utf8").split("\n").filter(Boolean)
    : [];
  if (!lines.includes(file)) lines.push(file);
  fs.writeFileSync(marker, `${lines.sort().join("\n")}\n`, "utf8");
}

/** 표시가 있으면 생성물을 다시 만들어 스테이징한다. 반환값: 종료 코드와 생성 여부 */
function regenerate() {
  process.chdir(runGit(["rev-parse", "--show-toplevel"]).trim());
  const marker = gitPath(REGENERATE_MARKER);
  if (!fs.existsSync(marker)) return { status: 0, regenerated: false };

  const conflicted = fs.readFileSync(marker, "utf8").trim().split("\n");
  console.log(
    [
      "계약 생성물이 병합 중 충돌해 다시 생성합니다:",
      ...conflicted.map((line) => `- ${line}`),
    ].join("\n")
  );
  const command = process.env.YAKGWA_CONTRACTS_GENERATE || DEFAULT_GENERATE;
  const res = spawnSync(command, { shell: true, stdio: "inherit" });
  if (res.status !== 0) {
    console.error(
      `\`${command}\`가 실패했습니다. 원본 파일을 고친 뒤 \`git commit\`으로 병합을 마치세요.`
    );
    return { status: 1, regenerated: false };
  }
  const paths = generatedPaths();
  if (paths.length > 0) runGit(["add", "-A", "--", ...paths]);
  fs.rmSync(marker, { force: true });
  console.log("다시 생성한 계약 생성물을 스테이징했습니다.");
  return { status: 0, regenerated: true };
}

function beforeMergeCommit() {
  const { status, regenerated } = regenerate();
  if (regenerated) fs.writeFileSync(gitPath(AMEND_MARKER), "", "utf8");
  return status;
}

function afterMerge() {
  const marker = gitPath(AMEND_MARKER);
  if (!fs.existsSync(marker)) return 0;
  fs.rmSync(marker, { force: true });
  process.chdir(runGit(["rev-parse", "--show-toplevel"]).trim());
  const staged = spawnSync("git", ["diff", "--cached", "--quiet"]);
  if (staged.status === 0) return 0;
  // 이 훅이 도는 동안에는 MERGE_HEAD가 남아 있어 `git commit --amend`를 쓸 수 없다.
  // 같은 부모·작성자·메시지에 인덱스 트리만 바꾼 커밋을 만들어 HEAD를 옮긴다.
  const head = runGit(["rev-parse", "HEAD"]).trim();
  const tree = runGit(["write-tree"]).trim();
  const parents = runGit(["rev-parse", "HEAD^@"]).trim().split("\n");
  const [name, email, date, message] = runGit([
    "log",
    "-1",
    "--format=%an%x00%ae%x00%ad%x00%B",
    "--date=raw",
    head,
  ]).split("\0");
  const commit = runGit(
    ["commit-tree", tree, ...parents.flatMap((p) => ["-p", p])],
    {
      input: message,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: name,
        GIT_AUTHOR_EMAIL: email,
        GIT_AUTHOR_DATE: date,
      },
    }
  ).trim();
  runGit([
    "update-ref",
    "-m",
    "merge-contracts: 다시 생성한 계약 생성물을 병합 커밋에 담음",
    "HEAD",
    commit,
    head,
  ]);
  console.log("다시 생성한 계약 생성물을 병합 커밋에 담았습니다.");
  return 0;
}

function main(argv) {
  if (argv[0] === "--regenerate") return regenerate().status;
  if (argv[0] === "--before-merge-commit") return beforeMergeCommit();
  if (argv[0] === "--after-merge") return afterMerge();

  const [, current, , file] = argv;
  if (!current || !file) {
    console.error(
      "사용법: merge-contracts.mjs %O %A %B %P | --regenerate | --before-merge-commit | --after-merge"
    );
    return 2;
  }
  // %A(우리 쪽)를 그대로 결과로 둔다. 내용은 병합 커밋 때 다시 생성한 결과로 바뀐다.
  recordConflict(file);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
