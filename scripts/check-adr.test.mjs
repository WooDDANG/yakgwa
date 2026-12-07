import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT_PATH = fileURLToPath(new URL("./check-adr.mjs", import.meta.url));

function runCheck(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "check-adr-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), content);
    }
    return spawnSync(process.execPath, [SCRIPT_PATH, dir], {
      encoding: "utf8",
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("저장소의 지금 ADR은 검사를 통과한다", () => {
  const result = spawnSync(process.execPath, [SCRIPT_PATH], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
});

test("번호와 제목이 맞는 ADR은 통과한다", () => {
  const result = runCheck({
    "0001-first.md": "# ADR-0001: 첫 결정\n",
    "0002-second-decision.md": "# ADR-0002: 둘째 결정\n",
  });
  assert.equal(result.status, 0, result.stderr);
});

test("두 ADR이 같은 번호를 쓰면 두 파일 이름을 모두 알리며 실패한다", () => {
  const result = runCheck({
    "0010-alpha.md": "# ADR-0010: 알파\n",
    "0010-beta.md": "# ADR-0010: 베타\n",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /0010/);
  assert.match(result.stderr, /0010-alpha\.md/);
  assert.match(result.stderr, /0010-beta\.md/);
});

test("NNNN-slug.md 형식이 아닌 파일 이름은 실패한다", () => {
  for (const name of [
    "10-short-number.md",
    "0013_underscore.md",
    "0013-Upper-Case.md",
    "0013-no-extension",
    "adr-0013.md",
  ]) {
    const result = runCheck({ [name]: "# ADR-0013: 제목\n" });
    assert.equal(result.status, 1, name);
    assert.ok(result.stderr.includes(name), name);
  }
});

test("제목의 ADR 번호가 파일 이름 번호와 다르면 실패한다", () => {
  const result = runCheck({ "0013-mismatch.md": "# ADR-0012: 다른 번호\n" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /0013-mismatch\.md/);
});

test("첫 줄이 ADR 제목 형식이 아니면 실패한다", () => {
  const result = runCheck({ "0013-no-title.md": "결정 본문만 있다\n" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /0013-no-title\.md/);
});
