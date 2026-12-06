import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT_PATH = fileURLToPath(
  new URL("./check-closing-issue.mjs", import.meta.url)
);

// 훅 안에서 테스트가 돌 때 git이 내보낸 GIT_DIR 등이 남아 있으면 임시 저장소가 아니라
// 이 저장소를 건드린다. 임시 저장소에서 부르는 모든 명령의 환경에서 지운다.
const LOCAL_GIT_ENV_VARS = execFileSync(
  "git",
  ["rev-parse", "--local-env-vars"],
  { encoding: "utf8" }
)
  .split("\n")
  .filter(Boolean);

function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const name of LOCAL_GIT_ENV_VARS) delete env[name];
  return env;
}

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: cleanEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function createTempRepo(t, branch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yakgwa-closing-issue-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.name", "Test User"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  fs.writeFileSync(path.join(dir, "README.md"), "init\n", "utf8");
  git(dir, ["add", "README.md"]);
  git(dir, ["commit", "-m", "chore: init"]);
  if (branch !== "main") git(dir, ["checkout", "-b", branch]);
  return dir;
}

function runCheck(t, { branch, message }) {
  const repo = createTempRepo(t, branch);
  const msgFile = path.join(repo, ".git", "COMMIT_EDITMSG");
  fs.writeFileSync(msgFile, message, "utf8");
  return spawnSync(process.execPath, [SCRIPT_PATH, msgFile], {
    cwd: repo,
    encoding: "utf8",
    env: cleanEnv(),
  });
}

const HUSKY_COMMIT_MSG = fileURLToPath(
  new URL("../.husky/commit-msg", import.meta.url)
);

// 임시 저장소에 이 저장소의 commit-msg 훅과 검사 스크립트를 깔고 실제 git commit으로 부른다.
// husky처럼 `sh -e`로 훅을 실행하고, commitlint는 가짜 pnpm으로 대신해 이 검사만 본다.
function installCommitMsgHook(t, repo) {
  fs.mkdirSync(path.join(repo, "scripts"));
  fs.copyFileSync(
    SCRIPT_PATH,
    path.join(repo, "scripts", "check-closing-issue.mjs")
  );
  const hooksDir = path.join(repo, ".git", "test-hooks");
  fs.mkdirSync(hooksDir);
  fs.writeFileSync(
    path.join(hooksDir, "commit-msg"),
    `#!/bin/sh\nexec sh -e "${HUSKY_COMMIT_MSG}" "$@"\n`,
    { mode: 0o755 }
  );
  git(repo, ["config", "core.hooksPath", hooksDir]);
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), "yakgwa-fake-pnpm-"));
  t.after(() => fs.rmSync(binDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(binDir, "pnpm"), "#!/bin/sh\nexit 0\n", {
    mode: 0o755,
  });
  return cleanEnv({ PATH: `${binDir}${path.delimiter}${process.env.PATH}` });
}

function commit(repo, env, args) {
  return spawnSync("git", ["commit", ...args], {
    cwd: repo,
    encoding: "utf8",
    env,
  });
}

test("commit-msg 훅은 브랜치 번호가 아닌 이슈를 닫는 커밋을 막는다", (t) => {
  const repo = createTempRepo(t, "fix/125-policy-release-retry");
  const env = installCommitMsgHook(t, repo);
  const res = commit(repo, env, [
    "--allow-empty",
    "-m",
    "fix(be): 재시도 정리\n\nCloses #115",
  ]);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /#125/);
  assert.match(res.stderr, /#115/);
  assert.equal(git(repo, ["log", "-1", "--format=%s"]), "chore: init");
});

test("commit-msg 훅은 번호 있는 브랜치에서 통합 브랜치를 합치는 merge 커밋을 막지 않는다", (t) => {
  const repo = createTempRepo(t, "feat/frontier-batch-1");
  git(repo, ["commit", "--allow-empty", "-m", "fix: x\n\nCloses #1"]);
  git(repo, ["checkout", "-b", "ticket/163-closing-issue-guard", "main"]);
  git(repo, ["commit", "--allow-empty", "-m", "feat: y\n\nRefs #163"]);
  const env = installCommitMsgHook(t, repo);
  const res = spawnSync(
    "git",
    ["merge", "--no-ff", "--no-edit", "feat/frontier-batch-1"],
    { cwd: repo, encoding: "utf8", env }
  );
  assert.equal(res.status, 0, res.stderr);
  assert.match(git(repo, ["log", "-1", "--format=%s"]), /^Merge branch/);
});

test("rebase 중처럼 HEAD가 브랜치에 붙어 있지 않으면 비교하지 않고 통과한다", (t) => {
  const repo = createTempRepo(t, "fix/125-retry");
  git(repo, ["checkout", "--detach"]);
  const env = installCommitMsgHook(t, repo);
  const res = commit(repo, env, [
    "--allow-empty",
    "-m",
    "fix: x\n\nCloses #115",
  ]);
  assert.equal(res.status, 0, res.stderr);
});

test("브랜치 번호가 아닌 이슈를 닫는 커밋은 두 번호를 함께 알리고 실패한다", (t) => {
  const res = runCheck(t, {
    branch: "fix/125-policy-release-retry",
    message: "fix(be): 재시도 정리\n\nCloses #115\n",
  });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /#125/);
  assert.match(res.stderr, /#115/);
});

test("다른 키워드(fixes, resolved)와 소문자로 닫아도 브랜치 번호가 아니면 실패한다", (t) => {
  for (const message of [
    "fix: x\n\nfixes #115\n",
    "fix: x\n\nResolved: #115\n",
  ]) {
    const res = runCheck(t, { branch: "fix/125-retry", message });
    assert.notEqual(res.status, 0, message);
  }
});

test("허용되는 커밋은 통과한다", async (t) => {
  const cases = [
    ["같은 번호를 닫는다", "fix/125-retry", "fix: x\n\nCloses #125\n"],
    ["Refs만 쓴다", "fix/125-retry", "fix: x\n\nRefs #115\n"],
    [
      "브랜치 번호와 함께 다른 번호도 닫는다",
      "fix/125-retry",
      "fix: x\n\nCloses #125\nCloses #115\n",
    ],
    ["main 브랜치", "main", "fix: x\n\nCloses #115\n"],
    ["번호 없는 브랜치", "chore/cleanup", "fix: x\n\nCloses #115\n"],
    [
      "끝에만 숫자가 붙은 통합 브랜치",
      "feat/frontier-batch-1",
      "fix: x\n\nCloses #163\nCloses #1\n",
    ],
    [
      "git이 지울 주석 줄에만 닫는 키워드가 있다",
      "fix/125-retry",
      "fix: x\n\n# Closes #115\n",
    ],
  ];
  for (const [name, branch, message] of cases) {
    await t.test(name, (st) => {
      const res = runCheck(st, { branch, message });
      assert.equal(res.status, 0, res.stderr);
    });
  }
});
