import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT_PATH = fileURLToPath(new URL("./setup-git.mjs", import.meta.url));

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function runSetup(cwd, args = [], env = process.env) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd,
    encoding: "utf8",
    env,
  });
}

function createTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yakgwa-git-setup-"));
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.name", "Test User"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  fs.writeFileSync(path.join(dir, "README.md"), "init\n", "utf8");
  git(dir, ["add", "README.md"]);
  git(dir, ["commit", "-m", "chore: init"]);
  return dir;
}

test("팀 표준 로컬 Git 설정을 적용하고 credential.interactive를 해제한다", (t) => {
  const repo = createTempRepo();
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));

  git(repo, ["config", "--local", "credential.interactive", "never"]);

  const res = runSetup(repo);
  assert.equal(res.status, 0, res.stderr);

  assert.equal(
    git(repo, ["config", "--local", "--get", "pull.rebase"]),
    "true"
  );
  assert.equal(
    git(repo, ["config", "--local", "--get", "rebase.autoStash"]),
    "true"
  );
  assert.equal(
    git(repo, ["config", "--local", "--get", "fetch.prune"]),
    "true"
  );
  assert.equal(
    git(repo, ["config", "--local", "--get", "push.autoSetupRemote"]),
    "true"
  );

  const interactive = spawnSync(
    "git",
    ["config", "--local", "--get", "credential.interactive"],
    { cwd: repo, encoding: "utf8" }
  );
  assert.notEqual(interactive.status, 0);
});

test("설정을 연속 2회 실행해도 멱등하게 성공한다", (t) => {
  const repo = createTempRepo();
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));

  const first = runSetup(repo);
  const second = runSetup(repo);

  assert.equal(first.status, 0, first.stderr);
  assert.equal(second.status, 0, second.stderr);
});

test("--check 모드는 미설정 시 실패(1)하고 설정 후에는 성공(0)한다", (t) => {
  const repo = createTempRepo();
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));

  const before = runSetup(repo, ["--check"]);
  assert.equal(before.status, 1);

  const applied = runSetup(repo);
  assert.equal(applied.status, 0, applied.stderr);

  const after = runSetup(repo, ["--check"]);
  assert.equal(after.status, 0, after.stderr);
});

test("원격과 갈라진 브랜치에서는 커밋을 바꾸지 않고 분기 안내를 출력한다", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yakgwa-git-diverged-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const remote = path.join(root, "remote.git");
  const cloneA = path.join(root, "clone-a");
  const cloneB = path.join(root, "clone-b");

  git(root, ["init", "--bare", "-b", "main", remote]);
  git(root, ["clone", remote, cloneA]);
  git(cloneA, ["config", "user.name", "User A"]);
  git(cloneA, ["config", "user.email", "a@example.com"]);
  git(cloneA, ["checkout", "-b", "main"]);
  fs.writeFileSync(path.join(cloneA, "file.txt"), "base\n", "utf8");
  git(cloneA, ["add", "file.txt"]);
  git(cloneA, ["commit", "-m", "chore: base"]);
  git(cloneA, ["push", "-u", "origin", "main"]);

  git(root, ["clone", remote, cloneB]);
  git(cloneB, ["config", "user.name", "User B"]);
  git(cloneB, ["config", "user.email", "b@example.com"]);

  // 원격에 B의 커밋 푸시
  fs.writeFileSync(path.join(cloneB, "remote-only.txt"), "from B\n", "utf8");
  git(cloneB, ["add", "remote-only.txt"]);
  git(cloneB, ["commit", "-m", "chore: remote commit"]);
  git(cloneB, ["push", "origin", "main"]);

  // A에서 로컬 커밋 생성 후 fetch하여 ahead 1, behind 1 상태 구성
  fs.writeFileSync(path.join(cloneA, "local-only.txt"), "from A\n", "utf8");
  git(cloneA, ["add", "local-only.txt"]);
  git(cloneA, ["commit", "-m", "chore: local commit"]);
  git(cloneA, ["fetch", "origin"]);

  const headBefore = git(cloneA, ["rev-parse", "HEAD"]);
  const res = runSetup(cloneA);
  const headAfter = git(cloneA, ["rev-parse", "HEAD"]);

  assert.equal(res.status, 0, res.stderr);
  assert.equal(headAfter, headBefore);
  assert.match(res.stdout, /ahead 1.*behind 1/);
  assert.match(res.stdout, /git pull --rebase/);
});

// husky 훅 폴더(.husky/_)는 생성물이라 추적되지 않는다. 새 worktree에는 없고, core.hooksPath가
// 그곳을 가리키면 git이 훅(commit-msg·pre-commit·pre-push)을 조용히 하나도 실행하지 않는다.
function createHuskyRepo(t) {
  const repo = createTempRepo();
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, ".husky"));
  fs.writeFileSync(path.join(repo, ".husky", "commit-msg"), "exit 0\n", "utf8");
  git(repo, ["add", ".husky"]);
  git(repo, ["commit", "-m", "chore: husky"]);
  git(repo, ["config", "--local", "core.hooksPath", ".husky/_"]);
  return repo;
}

/** `pnpm exec husky`를 흉내 내는 가짜 pnpm: .husky/_를 만들고 core.hooksPath를 맞춘다. */
function fakePnpmEnv(t, { fail = false } = {}) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "yakgwa-fake-pnpm-"));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  const body = fail
    ? "echo 'husky: 설치 실패' >&2\nexit 1\n"
    : 'test "$1 $2" = "exec husky" || exit 2\nmkdir -p .husky/_ && echo stub > .husky/_/commit-msg\ngit config core.hooksPath .husky/_\n';
  fs.writeFileSync(path.join(bin, "pnpm"), `#!/bin/sh\n${body}`, {
    mode: 0o755,
  });
  return { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
}

test("훅 폴더가 없는 worktree는 --check에서 훅이 실행되지 않는다고 알린다", (t) => {
  const repo = createHuskyRepo(t);
  const res = runSetup(repo, ["--check"]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /\.husky\/_/);
  assert.match(res.stderr, /훅이 실행되지 않/);
});

test("setup:git이 훅 폴더를 만들어 주고 이후 --check가 통과한다", (t) => {
  const repo = createHuskyRepo(t);
  const env = fakePnpmEnv(t);

  const res = runSetup(repo, [], env);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(fs.existsSync(path.join(repo, ".husky", "_", "commit-msg")));
  assert.match(res.stdout, /훅 폴더/);

  const check = runSetup(repo, ["--check"], env);
  assert.equal(check.status, 0, check.stderr);
});

test("훅 폴더를 만들지 못하면 조용히 넘어가지 않고 실패한다", (t) => {
  const repo = createHuskyRepo(t);
  const env = fakePnpmEnv(t, { fail: true });

  const res = runSetup(repo, [], env);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /pnpm install/);
});

test(".husky가 없는 저장소는 훅 폴더를 검사하지 않는다", (t) => {
  const repo = createTempRepo();
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  runSetup(repo);

  const res = runSetup(repo, ["--check"]);
  assert.equal(res.status, 0, res.stderr);
});
