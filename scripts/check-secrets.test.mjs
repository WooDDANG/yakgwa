import assert from "node:assert/strict";
import test from "node:test";
import { isForbiddenEnvFile, scanBuffer } from "./check-secrets.mjs";

test("실제 .env 파일은 차단하고 .env.example은 허용한다", () => {
  assert.equal(isForbiddenEnvFile(".env"), true);
  assert.equal(isForbiddenEnvFile("be/.env.local"), true);
  assert.equal(isForbiddenEnvFile(".env.example"), false);
  assert.equal(isForbiddenEnvFile("be/.env.example"), false);
});

test("가짜 API 키와 Private Key 패턴을 탐지한다", () => {
  const sampleLines = [
    `OPENAI_API_KEY=${["sk", "proj", "a".repeat(24)].join("-")}`,
    `GEMINI_API_KEY=${["AIza", "B".repeat(35)].join("")}`,
    `GITHUB_TOKEN=${["ghp", "C".repeat(36)].join("_")}`,
    `AWS_KEY=${["AKIA", "D".repeat(16)].join("")}`,
    ["-----BEGIN", "PRIVATE KEY-----"].join(" "),
  ].join("\n");

  const findings = scanBuffer("sample.txt", Buffer.from(sampleLines, "utf8"));
  const names = findings.map((f) => f.name);

  assert.deepEqual(names, [
    "OpenAI API Key",
    "Google / Gemini API Key",
    "GitHub Token",
    "AWS Access Key ID",
    "Private Key Block",
  ]);
});

test("정상적인 .env.example 더미 값과 바이너리 파일은 통과한다", () => {
  const safeEnv = [
    "OPENAI_API_KEY=",
    "GEMINI_API_KEY=",
    "AI_INTERNAL_TOKEN=replace-with-local-shared-secret",
  ].join("\n");

  assert.deepEqual(
    scanBuffer(".env.example", Buffer.from(safeEnv, "utf8")),
    []
  );
  assert.deepEqual(
    scanBuffer("image.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01])),
    []
  );
});
