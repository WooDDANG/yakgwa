import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 스테이징 또는 추적 파일에서 하드코딩된 시크릿·키 패턴을 탐지한다.
export const SECRET_PATTERNS = [
  { name: "OpenAI API Key", regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { name: "Google / Gemini API Key", regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  {
    name: "GitHub Token",
    regex:
      /\b(?:ghp_[A-Za-z0-9]{36}|gho_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})\b/g,
  },
  { name: "AWS Access Key ID", regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: "Slack Token", regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  {
    name: "Private Key Block",
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g,
  },
];

export const IGNORED_FILES = new Set([
  "scripts/check-secrets.mjs",
  "pnpm-lock.yaml",
]);

export function isForbiddenEnvFile(filePath) {
  const base = filePath.split("/").pop() ?? "";
  return (
    (base === ".env" || base.startsWith(".env.")) && base !== ".env.example"
  );
}

export function scanBuffer(filePath, buffer) {
  if (IGNORED_FILES.has(filePath)) return [];

  if (isForbiddenEnvFile(filePath)) {
    return [{ filePath, line: 1, name: "Committed .env file" }];
  }

  // 바이너리 파일은 스킵한다.
  if (buffer.includes(0)) return [];

  const findings = [];
  const lines = buffer.toString("utf8").split(/\r?\n/);
  lines.forEach((lineText, index) => {
    for (const pattern of SECRET_PATTERNS) {
      pattern.regex.lastIndex = 0;
      if (pattern.regex.test(lineText)) {
        findings.push({
          filePath,
          line: index + 1,
          name: pattern.name,
        });
      }
    }
  });
  return findings;
}

function getTargetFiles(modeAll) {
  const args = modeAll
    ? ["ls-files", "-z"]
    : ["diff", "--cached", "--name-only", "--diff-filter=ACM", "-z"];
  const output = execFileSync("git", args, { encoding: "utf8" });
  return output.split("\0").filter(Boolean);
}

function readTargetContent(filePath, modeAll) {
  if (modeAll) {
    return fs.readFileSync(filePath);
  }
  return execFileSync("git", ["show", `:${filePath}`]);
}

function runCli() {
  const modeAll = process.argv.includes("--all");
  const files = getTargetFiles(modeAll);
  const findings = [];

  for (const filePath of files) {
    if (IGNORED_FILES.has(filePath)) continue;

    if (isForbiddenEnvFile(filePath)) {
      findings.push({
        filePath,
        line: 1,
        name: "Committed .env file",
      });
      continue;
    }

    let buffer;
    try {
      buffer = readTargetContent(filePath, modeAll);
    } catch {
      continue;
    }

    findings.push(...scanBuffer(filePath, buffer));
  }

  if (findings.length > 0) {
    console.error(
      "[check-secrets] 민감 정보로 의심되는 항목이 감지되었습니다:"
    );
    for (const item of findings) {
      console.error(`  - ${item.filePath}:${item.line} (${item.name})`);
    }
    console.error(
      "실제 키/비밀번호는 .env로 분리하고 커밋에서 제거해 주세요. (.env.example에는 더미 값만 기재)"
    );
    process.exit(1);
  }

  console.log(
    `[check-secrets] ${files.length}개 파일 검사 완료 — 민감 정보 미발견.`
  );
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runCli();
}
