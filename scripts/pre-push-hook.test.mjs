import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const HOOK_PATH = fileURLToPath(new URL("../.husky/pre-push", import.meta.url));

// 가짜 pnpm으로 훅이 넘기는 인자와 GIT_DIR을 기록하고, 지정한 종료 코드로 끝낸다.
function runHook(t, { pnpmExitCode = 0 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yakgwa-pre-push-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const record = path.join(dir, "record.txt");
  fs.writeFileSync(
    path.join(dir, "pnpm"),
    `#!/bin/sh\necho "args=$*" > "${record}"\necho "GIT_DIR=\${GIT_DIR-unset}" >> "${record}"\nexit ${pnpmExitCode}\n`,
    { mode: 0o755 }
  );
  const result = spawnSync("sh", [HOOK_PATH], {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${dir}${path.delimiter}${process.env.PATH}`,
      GIT_DIR: "/path/to/pushing/repo/.git",
      GIT_INDEX_FILE: "/path/to/pushing/repo/.git/index",
    },
  });
  return { status: result.status, record: fs.readFileSync(record, "utf8") };
}

test("pre-push 훅은 push 전 검사 스크립트를 실행한다", (t) => {
  const { status, record } = runHook(t);
  assert.equal(status, 0);
  assert.match(record, /^args=run check:push$/m);
});

test("pre-push 훅은 git이 내보낸 저장소 환경변수를 지워 테스트의 git 명령이 이 저장소를 건드리지 않게 한다", (t) => {
  const { record } = runHook(t);
  assert.match(record, /^GIT_DIR=unset$/m);
});

test("push 전 검사가 실패하면 pre-push 훅도 실패해 push를 막는다", (t) => {
  const { status } = runHook(t, { pnpmExitCode: 1 });
  assert.notEqual(status, 0);
});
