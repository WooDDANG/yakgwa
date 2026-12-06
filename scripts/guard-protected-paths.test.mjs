import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { blockedReason } from "../.claude/hooks/guard-protected-paths.mjs";

const HOOK = fileURLToPath(
  new URL("../.claude/hooks/guard-protected-paths.mjs", import.meta.url)
);

test("독립 정답 평가 테스트에 닿는 셸 명령을 막는다", () => {
  for (const command of [
    "cat be/tests/evaluation/README.md",
    "ls be/tests/evaluation",
    "cp -r ./be/tests/evaluation/ground_truth /tmp/x",
  ]) {
    assert.ok(blockedReason(command), command);
  }
});

test("실제 .env 파일은 막고 .env.example은 허용한다", () => {
  for (const command of [
    "cat .env",
    "grep KEY ./.env",
    "cat be/.env.local",
    "source .env.production",
  ]) {
    assert.ok(blockedReason(command), command);
  }
  for (const command of [
    "cat .env.example",
    "cp .env.example .env.example.bak",
    "direnv allow .envrc",
  ]) {
    assert.equal(blockedReason(command), null, command);
  }
});

test("관계없는 명령은 통과시킨다", () => {
  for (const command of [
    "git status",
    "ls ai/evaluation",
    "pnpm run db:check:local",
    "",
  ]) {
    assert.equal(blockedReason(command), null, command);
  }
});

test("hook으로 실행하면 차단 시 종료 코드 2와 이유를 낸다", () => {
  const run = (command) =>
    spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ tool_input: { command } }),
      encoding: "utf8",
    });

  const blocked = run("cat .env");
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /차단/);

  assert.equal(run("git status").status, 0);
});
