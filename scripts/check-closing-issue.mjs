import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// commit-msg 단계에서 브랜치 이름의 이슈 번호와 커밋 메시지가 닫는 이슈 번호를 비교한다.
// 같은 worktree에서 다른 세션이 브랜치를 바꾼 사이 엉뚱한 브랜치에 커밋이 올라가는 것을 막는다(#163).

const CLOSING_KEYWORD =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#(\d+)\b/gi;

// `fix/125-policy-release-retry`처럼 경로 조각이 번호로 시작하는 브랜치만 이슈 브랜치로 본다.
// `feat/frontier-batch-1`처럼 끝에 붙은 숫자는 이슈 번호가 아니다.
export function branchIssueNumber(branch) {
  const match = /(?:^|\/)(\d+)(?:-|\/|$)/.exec(branch ?? "");
  return match ? match[1] : null;
}

export function closingIssueNumbers(message) {
  const numbers = [];
  for (const line of message.split("\n")) {
    if (line.startsWith("# ------------------------ >8")) break;
    if (line.startsWith("#")) continue;
    for (const match of line.matchAll(CLOSING_KEYWORD)) {
      if (!numbers.includes(match[1])) numbers.push(match[1]);
    }
  }
  return numbers;
}

// 문제가 없으면 null, 있으면 사용자에게 보여 줄 오류 문장을 돌려준다.
export function findMismatch(branch, message) {
  const branchNumber = branchIssueNumber(branch);
  if (!branchNumber) return null;
  const closing = closingIssueNumbers(message);
  if (closing.length === 0 || closing.includes(branchNumber)) return null;
  const others = closing.map((n) => `#${n}`).join(", ");
  return `브랜치 ${branch}는 #${branchNumber}인데 커밋은 ${others}를 닫는다.`;
}

function currentBranch() {
  try {
    return execFileSync("git", ["symbolic-ref", "--short", "-q", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    // rebase 중처럼 HEAD가 브랜치를 가리키지 않으면 비교할 번호가 없다.
    return null;
  }
}

function main() {
  const msgFile = process.argv[2];
  if (!msgFile) {
    console.error(
      "사용법: node scripts/check-closing-issue.mjs <커밋 메시지 파일>"
    );
    process.exit(2);
  }
  const error = findMismatch(currentBranch(), fs.readFileSync(msgFile, "utf8"));
  if (error) {
    console.error(error);
    console.error(
      "브랜치가 맞는지 확인하거나, 이 브랜치의 이슈도 함께 닫거나, 닫지 않을 이슈는 Refs #N으로 적는다."
    );
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  main();
}
