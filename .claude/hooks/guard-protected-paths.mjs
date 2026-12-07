#!/usr/bin/env node
// PreToolUse(Bash) hook: 셸 명령으로 독립 정답 평가 테스트와 실제 .env 파일에 접근하는 것을 막는다.
// settings.json의 permissions.deny는 Read·Edit·Write 도구만 막으므로 cat·sed·cp 같은 셸 경로를 여기서 닫는다.
// 종료 코드 2는 Claude Code가 도구 호출을 거부하고 stderr를 모델에게 돌려주는 신호다.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RULES = [
  {
    pattern: /be\/tests\/evaluation/,
    reason:
      "be/tests/evaluation/은 AI 접근 차단 구역(독립 정답 평가)이다. 평가 기준 변경은 사람이 직접 한다.",
  },
  {
    // .env, .env.local, .env.production 등 실제 값 파일만 막고 .env.example은 허용한다(check-secrets.mjs와 같은 기준)
    // 앱 실행은 파일 이름을 명령에 쓰지 않는 `pnpm dev:be`·`pnpm app <대상>`(scripts/run-app.mjs)으로 하므로 이 규칙에 걸리지 않는다.
    // 그 스크립트는 정해진 대상만 실행하고 값을 출력하지 않으므로 여기에 따로 예외를 두지 않는다.
    pattern: /(^|[^\w.-])\.env(?!\.example(?![\w.-]))(\.[\w-]+)?(?![\w.-])/,
    reason:
      ".env 파일에는 API 키가 있다. 값을 읽지 말고 .env.example을 참고한다.",
  },
];

/** 명령이 막혀야 하면 그 이유를, 아니면 null을 돌려준다. */
export function blockedReason(command) {
  return (
    RULES.find(({ pattern }) => pattern.test(command ?? ""))?.reason ?? null
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const reason = blockedReason(input?.tool_input?.command);
  if (reason) {
    process.stderr.write(`차단: ${reason}\n`);
    process.exit(2);
  }
}
