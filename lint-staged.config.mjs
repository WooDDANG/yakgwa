// 커밋 전 검사: 스테이징된 파일의 위치에 따라 각 패키지의 기존 설정으로 검사한다.
// 명령은 저장소 루트에서 실행되므로 lint는 `pnpm --dir`로 패키지 디렉터리에서 실행해
// FE의 .oxlintrc.json, BE의 eslint.config.mjs(ignore 포함)를 그대로 쓴다.
export default {
  "*": "prettier --ignore-unknown --write",
  "ai/**/*.py": "sh scripts/ai-ruff.sh",
  // oxlint 기본 규칙(no-debugger 등)은 경고 수준이라 --deny-warnings가 있어야 위반이 커밋을 막는다.
  "fe/**/*.{ts,tsx,js,jsx}": "pnpm --dir fe exec oxlint --deny-warnings",
  "be/**/*.{ts,js,mjs}": "pnpm --dir be exec eslint",
  // 스키마 검증은 파일 목록을 받지 않고 본 스키마와 디버깅 스키마를 모두 검증한다. DB 연결은 필요 없다.
  "be/prisma/**/*.prisma": () => "pnpm --dir be run db:validate",
  // ADR 번호 중복은 다른 파일과 견줘야 보이므로 파일 목록 대신 docs/adr/ 전체를 검사한다.
  "docs/adr/**": () => "pnpm run check:adr",
};
