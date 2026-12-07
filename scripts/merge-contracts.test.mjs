import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPTS_DIR = fileURLToPath(new URL(".", import.meta.url));
const GENERATED = "contracts/assessment/result.schema.json";

// 훅이 물려준 GIT_DIR·GIT_INDEX_FILE 등이 남으면 임시 저장소가 아니라 이 저장소를 건드린다.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))
);

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function tryGit(cwd, args) {
  return spawnSync("git", args, { cwd, encoding: "utf8", env });
}

function write(repo, file, content) {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), content, "utf8");
}

function read(repo, file) {
  return fs.readFileSync(path.join(repo, file), "utf8");
}

// 가짜 생성기: 원본(src/fields.txt)의 줄을 한 줄짜리 JSON으로 만든다. 두 쪽이 원본의 다른 줄을
// 바꾸면 원본은 저절로 병합되지만, 생성물은 같은 줄이 바뀌어 일반 병합으로는 충돌한다.
const GENERATOR = `import fs from "node:fs";
const fields = fs.readFileSync("src/fields.txt", "utf8").split("\\n").filter(Boolean);
fs.mkdirSync("contracts/assessment", { recursive: true });
fs.writeFileSync("${GENERATED}", JSON.stringify({ fields }) + "\\n");
`;

function generated(fields) {
  return `${JSON.stringify({ fields })}\n`;
}

/** 저장소 설정(setup:git)과 병합 커밋 직전 훅을 갖춘 임시 저장소 */
function createRepo(t, { configure = true } = {}) {
  const repo = fs.mkdtempSync(
    path.join(os.tmpdir(), "yakgwa-merge-contracts-")
  );
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  git(repo, ["init", "-b", "main"]);
  git(repo, ["config", "user.name", "Test User"]);
  git(repo, ["config", "user.email", "test@example.com"]);

  fs.mkdirSync(path.join(repo, "scripts"));
  for (const name of ["merge-contracts.mjs", "setup-git.mjs"]) {
    fs.copyFileSync(
      path.join(SCRIPTS_DIR, name),
      path.join(repo, "scripts", name)
    );
  }
  write(repo, "gen.mjs", GENERATOR);
  write(
    repo,
    ".gitattributes",
    "contracts/*/*.schema.json merge=yakgwa-contracts\n"
  );
  // 저장소의 .husky 훅이 부르는 것과 같은 명령
  const hooks = path.join(repo, ".hooks");
  for (const [hook, mode] of [
    ["pre-commit", "--regenerate"],
    ["pre-merge-commit", "--before-merge-commit"],
    ["post-merge", "--after-merge"],
  ]) {
    write(repo, `.hooks/${hook}`, `node scripts/merge-contracts.mjs ${mode}\n`);
    fs.chmodSync(path.join(hooks, hook), 0o755);
  }
  git(repo, ["config", "core.hooksPath", hooks]);
  if (configure) {
    const res = spawnSync(process.execPath, ["scripts/setup-git.mjs"], {
      cwd: repo,
      encoding: "utf8",
      env,
    });
    assert.equal(res.status, 0, res.stderr);
  }

  write(repo, "src/fields.txt", "a\nb\nc\nd\n");
  write(repo, "notes.txt", "base\n");
  write(repo, GENERATED, generated(["a", "b", "c", "d"]));
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-m", "chore: base"]);
  return repo;
}

/** 한 브랜치에서 원본을 바꾸고 생성물을 다시 만들어 커밋한다 */
function commitChange(repo, branch, fields, extra = {}) {
  git(repo, ["checkout", "-q", "-B", branch, "main"]);
  write(repo, "src/fields.txt", `${fields.join("\n")}\n`);
  write(repo, GENERATED, generated(fields));
  for (const [file, content] of Object.entries(extra))
    write(repo, file, content);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", `feat: ${branch}`]);
}

function mergeEnv() {
  return { ...env, YAKGWA_CONTRACTS_GENERATE: "node gen.mjs" };
}

test("생성물이 충돌하면 병합 커밋에 병합된 원본으로 다시 생성한 결과가 담긴다", (t) => {
  const repo = createRepo(t);
  commitChange(repo, "left", ["a-left", "b", "c", "d"]);
  commitChange(repo, "right", ["a", "b", "c", "d-right"]);

  git(repo, ["checkout", "-q", "left"]);
  const left = git(repo, ["rev-parse", "HEAD"]);
  const res = spawnSync("git", ["merge", "--no-edit", "right"], {
    cwd: repo,
    encoding: "utf8",
    env: mergeEnv(),
  });
  assert.equal(res.status, 0, res.stdout + res.stderr);

  assert.equal(
    git(repo, ["show", `HEAD:${GENERATED}`]) + "\n",
    generated(["a-left", "b", "c", "d-right"])
  );
  assert.equal(git(repo, ["status", "--porcelain"]), "");
  // 병합 커밋 하나로 남는다: 부모는 두 브랜치, 메시지는 git merge가 만든 그대로
  assert.deepEqual(
    git(repo, ["rev-list", "--parents", "-n", "1", "HEAD"]).split(" ").slice(1),
    [left, git(repo, ["rev-parse", "right"])]
  );
  assert.equal(
    git(repo, ["log", "-1", "--format=%s"]),
    "Merge branch 'right' into left"
  );
});

test("다른 파일 충돌로 병합이 멈추면 생성물은 충돌로 남지 않고, 충돌을 푼 커밋에서 다시 생성된다", (t) => {
  const repo = createRepo(t);
  commitChange(repo, "left", ["a-left", "b", "c", "d"], {
    "notes.txt": "left\n",
  });
  commitChange(repo, "right", ["a", "b", "c", "d-right"], {
    "notes.txt": "right\n",
  });

  git(repo, ["checkout", "-q", "left"]);
  const merge = spawnSync("git", ["merge", "--no-edit", "right"], {
    cwd: repo,
    encoding: "utf8",
    env: mergeEnv(),
  });
  assert.notEqual(merge.status, 0);
  assert.equal(
    git(repo, ["diff", "--name-only", "--diff-filter=U"]),
    "notes.txt"
  );

  write(repo, "notes.txt", "both\n");
  git(repo, ["add", "notes.txt"]);
  const commit = spawnSync("git", ["commit", "--no-edit"], {
    cwd: repo,
    encoding: "utf8",
    env: mergeEnv(),
  });
  assert.equal(commit.status, 0, commit.stdout + commit.stderr);

  assert.equal(
    git(repo, ["show", `HEAD:${GENERATED}`]) + "\n",
    generated(["a-left", "b", "c", "d-right"])
  );
  assert.equal(git(repo, ["status", "--porcelain"]), "");
});

test("생성기가 실패하면 병합 커밋을 만들지 않는다", (t) => {
  const repo = createRepo(t);
  commitChange(repo, "left", ["a-left", "b", "c", "d"]);
  commitChange(repo, "right", ["a", "b", "c", "d-right"]);

  git(repo, ["checkout", "-q", "left"]);
  const before = git(repo, ["rev-parse", "HEAD"]);
  const res = spawnSync("git", ["merge", "--no-edit", "right"], {
    cwd: repo,
    encoding: "utf8",
    env: { ...env, YAKGWA_CONTRACTS_GENERATE: "exit 1" },
  });
  assert.notEqual(res.status, 0);
  assert.equal(git(repo, ["rev-parse", "HEAD"]), before);
});

test("생성물 충돌이 없으면 커밋 훅은 아무것도 하지 않는다", (t) => {
  const repo = createRepo(t);
  write(repo, "notes.txt", "changed\n");
  git(repo, ["add", "notes.txt"]);
  const res = spawnSync("git", ["commit", "-m", "chore: notes"], {
    cwd: repo,
    encoding: "utf8",
    env: { ...env, YAKGWA_CONTRACTS_GENERATE: "exit 1" },
  });
  assert.equal(res.status, 0, res.stdout + res.stderr);
});

test("merge driver를 설정하지 않으면 생성물은 일반 충돌로 남고 check:git이 실패한다", (t) => {
  const repo = createRepo(t, { configure: false });
  commitChange(repo, "left", ["a-left", "b", "c", "d"]);
  commitChange(repo, "right", ["a", "b", "c", "d-right"]);

  git(repo, ["checkout", "-q", "left"]);
  const merge = tryGit(repo, ["merge", "--no-edit", "right"]);
  assert.notEqual(merge.status, 0);
  assert.equal(
    git(repo, ["diff", "--name-only", "--diff-filter=U"]),
    GENERATED
  );

  const check = spawnSync(
    process.execPath,
    ["scripts/setup-git.mjs", "--check"],
    { cwd: repo, encoding: "utf8", env }
  );
  assert.equal(check.status, 1);
  assert.match(check.stderr, /merge\.yakgwa-contracts\.driver/);
});

test("rebase에서 생성물이 충돌하면 rebase 뒤 첫 커밋이 다시 생성한다", (t) => {
  const repo = createRepo(t);
  commitChange(repo, "left", ["a-left", "b", "c", "d"]);
  commitChange(repo, "right", ["a", "b", "c", "d-right"]);

  git(repo, ["checkout", "-q", "left"]);
  const rebase = spawnSync("git", ["rebase", "right"], {
    cwd: repo,
    encoding: "utf8",
    env: mergeEnv(),
  });
  assert.equal(rebase.status, 0, rebase.stdout + rebase.stderr);

  write(repo, "notes.txt", "next\n");
  git(repo, ["add", "notes.txt"]);
  const commit = spawnSync("git", ["commit", "-m", "chore: next"], {
    cwd: repo,
    encoding: "utf8",
    env: mergeEnv(),
  });
  assert.equal(commit.status, 0, commit.stdout + commit.stderr);
  assert.equal(
    git(repo, ["show", `HEAD:${GENERATED}`]) + "\n",
    generated(["a-left", "b", "c", "d-right"])
  );
});
