import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BE_TESTS = path.join(ROOT, "be/tests");
// 독립 정답 평가 테스트(ADR-0003)는 사람이 관리하는 별도 경계라 이 검사에서 열어 보지 않는다.
const EVALUATION = path.join(BE_TESTS, "evaluation");

// be/tests의 테스트 파일(평가 테스트 제외)을 be 기준 상대 경로로 모은다.
function backendTestFiles(dir = BE_TESTS) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return full === EVALUATION ? [] : backendTestFiles(full);
    }
    return entry.name.endsWith(".test.ts")
      ? [path.relative(path.join(ROOT, "be"), full)]
      : [];
  });
}

const usesMysql = (file) =>
  /TEST_DATABASE_URL|TEST_DEBUG_DATABASE_URL|support\/policy-mysql/.test(
    fs.readFileSync(path.join(ROOT, "be", file), "utf8")
  );

// 루트 test:policy가 실제로 실행할 테스트 파일을 vitest list로 확인한다.
function policyTestFiles() {
  const { scripts } = JSON.parse(
    fs.readFileSync(path.join(ROOT, "package.json"), "utf8")
  );
  const command = scripts["test:policy"].replace(
    "vitest run",
    "vitest list --filesOnly"
  );
  assert.notEqual(command, scripts["test:policy"]);
  const output = execSync(command, { cwd: ROOT, encoding: "utf8" });
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.endsWith(".test.ts"));
}

test("MySQL이 필요한 BE 테스트는 이름이 -mysql.test.ts로 끝난다", () => {
  const misnamed = backendTestFiles().filter(
    (file) => usesMysql(file) && !file.endsWith("-mysql.test.ts")
  );
  assert.deepEqual(misnamed, []);
});

test("push 전 정책 테스트는 DB 없이 도는 BE 테스트를 빠짐없이 고르고 MySQL 테스트는 뺀다", () => {
  const selected = policyTestFiles().sort();
  const expected = backendTestFiles()
    .filter((file) => !file.endsWith("-mysql.test.ts"))
    .sort();

  assert.deepEqual(selected, expected);
  assert.ok(selected.includes("tests/next-actions.test.ts"));
  assert.ok(selected.every((file) => !file.includes("mysql")));
});
