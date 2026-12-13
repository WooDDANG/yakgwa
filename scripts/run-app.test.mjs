import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  exampleKeys,
  mainCheckoutPath,
  resolveEnvFile,
  withDatabaseName,
} from "./run-app.mjs";

const SCRIPT_PATH = path.join(import.meta.dirname, "run-app.mjs");
const ENV_FILE = ".env";
const SECRET = "dummy-secret-for-test";
// 대상 db:check:local 자리에 두는 가짜 스크립트: 값이 전달됐는지만 종료 코드로 알린다.
const FAKE_CHECK = `process.exit(process.env.YAKGWA_TEST_VALUE === ${JSON.stringify(SECRET)} ? 0 : 3);\n`;

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

/** 메인 checkout과 그 worktree 하나를 만든다. */
function createRepoWithWorktree(t) {
  const base = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "yakgwa run app "))
  );
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const main = path.join(base, "main");
  fs.mkdirSync(path.join(main, "scripts"), { recursive: true });
  git(main, ["init", "-b", "main"]);
  git(main, ["config", "user.name", "Test User"]);
  git(main, ["config", "user.email", "test@example.com"]);
  fs.writeFileSync(
    path.join(main, `${ENV_FILE}.example`),
    '# 설명\nDATABASE_URL="mysql://example"\n# POLICY_COMMIT_SHA=\nBE_PORT=3000\n'
  );
  fs.writeFileSync(
    path.join(main, "scripts", "check-local-db.mjs"),
    FAKE_CHECK
  );
  fs.writeFileSync(path.join(main, ".gitignore"), `${ENV_FILE}\n`);
  git(main, ["add", "."]);
  git(main, ["commit", "-m", "chore: init"]);
  const worktree = path.join(base, "wt");
  git(main, ["worktree", "add", "-b", "feature", worktree]);
  return { main, worktree };
}

function runScript(cwd, args) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd,
    encoding: "utf8",
    // 셸에 이미 있는 변수는 파일 값보다 우선하므로 시험용 변수는 지운다.
    env: Object.fromEntries(
      Object.entries(process.env).filter(([key]) => key !== "YAKGWA_TEST_VALUE")
    ),
  });
}

test("worktree list의 첫 항목을 메인 checkout으로 본다", () => {
  assert.equal(
    mainCheckoutPath(
      "worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree /repo/.claude/worktrees/x\nHEAD def\n"
    ),
    "/repo"
  );
  assert.equal(mainCheckoutPath(""), null);
});

test("worktree에서는 메인 checkout의 파일을, 없으면 현재 checkout의 파일을 찾는다", (t) => {
  const { main, worktree } = createRepoWithWorktree(t);
  assert.equal(resolveEnvFile(worktree), null);

  fs.writeFileSync(path.join(worktree, ENV_FILE), "X=1\n");
  assert.equal(resolveEnvFile(worktree), path.join(worktree, ENV_FILE));

  fs.writeFileSync(path.join(main, ENV_FILE), "X=1\n");
  assert.equal(resolveEnvFile(worktree), path.join(main, ENV_FILE));
});

test("값은 출력하지 않고 경로만 넘겨 자식 프로세스에 환경 변수를 전달한다", (t) => {
  const { main, worktree } = createRepoWithWorktree(t);
  fs.writeFileSync(path.join(main, ENV_FILE), `YAKGWA_TEST_VALUE=${SECRET}\n`);
  const result = runScript(worktree, ["db:check:local"]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(path.join(main, ENV_FILE)));
  assert.ok(!`${result.stdout}${result.stderr}`.includes(SECRET));
});

test("파일이 없으면 예시 파일의 키 이름을 안내하고 0이 아닌 코드로 끝난다", (t) => {
  const { worktree } = createRepoWithWorktree(t);
  const result = runScript(worktree, ["be"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DATABASE_URL, BE_PORT/);
  assert.match(result.stderr, /선택 키.*POLICY_COMMIT_SHA/);
  assert.ok(!result.stderr.includes("mysql://example"));
});

test("정해진 대상이 아니거나 인자가 더 붙으면 실행하지 않는다", (t) => {
  const { main, worktree } = createRepoWithWorktree(t);
  fs.writeFileSync(path.join(main, ENV_FILE), "X=1\n");
  for (const args of [[], ["printenv"], ["be", "--inspect"]]) {
    const result = runScript(worktree, args);
    assert.equal(result.status, 1, args.join(" "));
    assert.match(result.stderr, /사용법/);
  }
});

test("예시 파일에서 필수 키와 선택 키 이름만 뽑는다", () => {
  assert.deepEqual(
    exampleKeys('# 제목\nA=1\n# B=\n  C="x"\nnot a key\n# 설명 문장\n'),
    { required: ["A", "C"], optional: ["B"] }
  );
});

test("YAKGWA_DB_NAME이 있으면 DATABASE_URL의 데이터베이스 이름만 바꾼다", () => {
  const env = {
    DATABASE_URL: "mysql://user:secret@127.0.0.1:13306/yakgwa",
    YAKGWA_DB_NAME: "yakgwa_dev",
  };
  assert.equal(
    withDatabaseName(env).DATABASE_URL,
    "mysql://user:secret@127.0.0.1:13306/yakgwa_dev"
  );
  const untouched = { DATABASE_URL: env.DATABASE_URL };
  assert.equal(withDatabaseName(untouched), untouched);
  assert.throws(() =>
    withDatabaseName({ ...env, YAKGWA_DB_NAME: "yakgwa; DROP DATABASE x" })
  );
});
