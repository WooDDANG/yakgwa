import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import config from "../lint-staged.config.mjs";

const ROOT = "/repo";

// lint-staged처럼 저장소 루트 기준 상대 경로로 glob을 맞추고, 명령에는 절대 경로를 넘긴다.
// 슬래시가 없는 glob("*")은 파일 이름에만 맞춘다(lint-staged의 matchBase 동작).
async function commandsFor(stagedFiles) {
  const commands = [];
  for (const [glob, task] of Object.entries(config)) {
    const matched = stagedFiles.filter((file) =>
      path.matchesGlob(glob.includes("/") ? file : path.basename(file), glob)
    );
    if (matched.length === 0) continue;
    const absolute = matched.map((file) => path.join(ROOT, file));
    const result =
      typeof task === "function"
        ? await task(absolute)
        : `${task} ${absolute.join(" ")}`;
    commands.push(...[result].flat());
  }
  return commands;
}

test("FE 스크립트 파일은 FE 패키지 디렉터리에서 oxlint로 검사하고 경고도 위반으로 본다", async () => {
  const commands = await commandsFor(["fe/src/App.tsx"]);
  assert.ok(
    commands.includes(
      "pnpm --dir fe exec oxlint --deny-warnings /repo/fe/src/App.tsx"
    )
  );
});

test("BE 스크립트 파일은 BE 패키지 디렉터리에서 ESLint로 검사한다", async () => {
  const commands = await commandsFor(["be/src/app.ts", "be/eslint.config.mjs"]);
  assert.ok(
    commands.includes(
      "pnpm --dir be exec eslint /repo/be/src/app.ts /repo/be/eslint.config.mjs"
    )
  );
});

test("TS 파일만 바뀐 커밋에서는 Prisma 스키마 검증을 실행하지 않는다", async () => {
  const commands = await commandsFor(["fe/src/App.tsx", "be/src/app.ts"]);
  assert.ok(!commands.some((command) => command.includes("db:validate")));
});

test("Prisma 스키마만 바뀐 커밋에서는 스키마 검증만 하고 lint는 실행하지 않는다", async () => {
  for (const schema of [
    "be/prisma/schema.prisma",
    "be/prisma/debug/schema.prisma",
  ]) {
    const commands = await commandsFor([schema]);
    assert.ok(commands.includes("pnpm --dir be run db:validate"), schema);
    assert.ok(
      !commands.some((command) => /oxlint|eslint/.test(command)),
      schema
    );
  }
});

test("기존 Prettier와 Ruff 검사는 그대로 실행한다", async () => {
  const commands = await commandsFor(["README.md", "ai/app/main.py"]);
  assert.ok(
    commands.includes(
      "prettier --ignore-unknown --write /repo/README.md /repo/ai/app/main.py"
    )
  );
  assert.ok(commands.includes("sh scripts/ai-ruff.sh /repo/ai/app/main.py"));
});

test("ADR 파일이 바뀌면 docs/adr/ 전체의 번호와 이름을 검사한다", async () => {
  const commands = await commandsFor(["docs/adr/0013-new-decision.md"]);
  assert.ok(commands.includes("pnpm run check:adr"));
});

test("ADR이 아닌 문서만 바뀐 커밋에서는 ADR 검사를 실행하지 않는다", async () => {
  const commands = await commandsFor(["docs/agents/domain.md", "README.md"]);
  assert.ok(!commands.includes("pnpm run check:adr"));
});
