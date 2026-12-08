import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { parseWorktrees, selectPrunable } from "./prune-worktrees.mjs";

const SCRIPT_PATH = fileURLToPath(
  new URL("./prune-worktrees.mjs", import.meta.url)
);

test("porcelain 출력을 읽는다(경로에 공백, 분리된 HEAD, 잠김)", () => {
  const text = [
    "worktree /repo/2. School/yakgwa",
    "HEAD aaaaaaa1111111111111111111111111111111aa",
    "branch refs/heads/main",
    "",
    "worktree /repo/2. School/yakgwa/.claude/worktrees/a b",
    "HEAD bbbbbbb1111111111111111111111111111111bb",
    "branch refs/heads/ticket/1-x",
    "locked 다른 세션이 쓰는 중",
    "",
    "worktree /repo/2. School/yakgwa/.claude/worktrees/agent-1",
    "HEAD ccccccc1111111111111111111111111111111cc",
    "detached",
    "",
  ].join("\n");
  const entries = parseWorktrees(text);
  assert.equal(entries.length, 3);
  assert.equal(entries[0].path, "/repo/2. School/yakgwa");
  assert.equal(entries[0].branch, "main");
  assert.equal(entries[1].path, "/repo/2. School/yakgwa/.claude/worktrees/a b");
  assert.equal(entries[1].locked, true);
  assert.equal(entries[2].branch, null);
  assert.equal(entries[2].head.length, 40);
});

test("정리 대상은 .claude/worktrees 아래의 병합됐고 깨끗하고 잠기지 않은 것뿐이다", () => {
  const root = "/repo";
  const wt = (name, extra = {}) => ({
    path: `${root}/.claude/worktrees/${name}`,
    head: name.padEnd(40, "0"),
    branch: name,
    locked: false,
    ...extra,
  });
  const entries = [
    { path: root, head: "m".repeat(40), branch: "main", locked: false },
    wt("merged"),
    wt("ahead"),
    wt("dirty"),
    wt("locked", { locked: true }),
    wt("current"),
    wt("fresh"),
    {
      path: "/elsewhere/other",
      head: "o".repeat(40),
      branch: "o",
      locked: false,
    },
  ];
  const { prunable, kept } = selectPrunable(entries, {
    mainRoot: root,
    cwd: `${root}/.claude/worktrees/current/ai`,
    isMerged: (e) => e.branch !== "ahead",
    isClean: (e) => e.branch !== "dirty",
    isRecent: (e) => e.branch === "fresh",
  });
  assert.deepEqual(
    prunable.map((e) => e.branch),
    ["merged"]
  );
  const reasons = Object.fromEntries(
    kept.map((k) => [k.entry.branch, k.reason])
  );
  assert.equal(reasons.ahead, "병합되지 않음");
  assert.equal(reasons.dirty, "변경이 남아 있음");
  assert.equal(reasons.locked, "잠겨 있음");
  assert.equal(reasons.current, "지금 쓰는 worktree");
  // 방금 origin/main에서 만든 worktree는 HEAD가 곧 origin/main이라 병합됨·깨끗함으로 보인다
  assert.equal(reasons.fresh, "최근 사용");
  assert.equal(reasons.main, undefined); // 메인 checkout은 목록에도 나오지 않는다
});

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function createRepoWithWorktrees(t) {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "yakgwa prune "))
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.name", "Test User"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  fs.writeFileSync(path.join(dir, "a.txt"), "base\n", "utf8");
  git(dir, ["add", "a.txt"]);
  git(dir, ["commit", "-m", "chore: base"]);

  const add = (name, branch) =>
    git(dir, [
      "worktree",
      "add",
      "-q",
      "-b",
      branch,
      `.claude/worktrees/${name}`,
    ]);
  add("merged", "ticket/merged");
  add("ahead", "ticket/ahead");
  add("dirty", "ticket/dirty");
  add("locked", "ticket/locked");
  git(dir, [
    "worktree",
    "add",
    "-q",
    "-b",
    "ticket/outside",
    "../outside-" + path.basename(dir),
  ]);

  const ahead = path.join(dir, ".claude/worktrees/ahead");
  git(ahead, ["config", "user.name", "Test User"]);
  git(ahead, ["config", "user.email", "test@example.com"]);
  fs.writeFileSync(path.join(ahead, "b.txt"), "new\n", "utf8");
  git(ahead, ["add", "b.txt"]);
  git(ahead, ["commit", "-m", "chore: ahead"]);
  fs.writeFileSync(
    path.join(dir, ".claude/worktrees/dirty/a.txt"),
    "changed\n",
    "utf8"
  );
  git(dir, ["worktree", "lock", ".claude/worktrees/locked"]);
  t.after(() =>
    fs.rmSync(path.join(path.dirname(dir), "outside-" + path.basename(dir)), {
      recursive: true,
      force: true,
    })
  );
  return dir;
}

function run(cwd, args) {
  return spawnSync(
    process.execPath,
    [
      SCRIPT_PATH,
      "--base",
      "main",
      "--no-fetch",
      "--min-age-hours",
      "0",
      ...args,
    ],
    {
      cwd,
      encoding: "utf8",
    }
  );
}

test("기본은 목록만 보이고 지우지 않는다", (t) => {
  const repo = createRepoWithWorktrees(t);
  const res = run(repo, []);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /정리할 worktree 1개/);
  assert.match(res.stdout, /worktrees\/merged/);
  assert.doesNotMatch(res.stdout, /worktrees\/ahead\b.*정리/);
  assert.match(res.stdout, /--apply/);
  assert.ok(fs.existsSync(path.join(repo, ".claude/worktrees/merged")));
});

test("--apply는 정리 대상만 지우고 나머지와 브랜치는 둔다", (t) => {
  const repo = createRepoWithWorktrees(t);
  const res = run(repo, ["--apply"]);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(!fs.existsSync(path.join(repo, ".claude/worktrees/merged")));
  for (const kept of ["ahead", "dirty", "locked"]) {
    assert.ok(
      fs.existsSync(path.join(repo, ".claude/worktrees", kept)),
      `${kept}는 남아야 한다`
    );
  }
  assert.match(
    git(repo, ["branch", "--list", "ticket/merged"]),
    /ticket\/merged/
  );
});

test("기준 브랜치가 없으면 실패한다", (t) => {
  const repo = createRepoWithWorktrees(t);
  const res = spawnSync(
    process.execPath,
    [SCRIPT_PATH, "--base", "nope", "--no-fetch"],
    { cwd: repo, encoding: "utf8" }
  );
  assert.equal(res.status, 1);
  assert.match(res.stderr, /nope/);
});

test("기본 설정은 방금 만든 worktree를 최근 사용으로 보고 지우지 않는다", (t) => {
  const repo = createRepoWithWorktrees(t);
  const res = spawnSync(
    process.execPath,
    [SCRIPT_PATH, "--base", "main", "--no-fetch", "--apply"],
    { cwd: repo, encoding: "utf8" }
  );
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /정리할 worktree 0개/);
  assert.match(res.stdout, /최근 사용/);
  assert.ok(fs.existsSync(path.join(repo, ".claude/worktrees/merged")));
});
