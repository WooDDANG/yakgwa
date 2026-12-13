#!/usr/bin/env node
// 저장소 루트의 환경 변수 파일을 경로로만 넘겨 앱 명령을 실행한다.
// worktree에는 그 파일이 없으므로 메인 checkout(`git worktree list`의 첫 항목)의 파일을 먼저 찾고,
// 없으면 현재 checkout의 파일을 쓴다. 이 스크립트는 파일 내용을 읽거나 출력하지 않는다.
// 값은 node의 --env-file로 자식 프로세스 환경에만 들어간다.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const SCRIPT_PATH = import.meta.filename;
const ENV_FILE_NAME = ".env";
const EXAMPLE_FILE_NAME = `${ENV_FILE_NAME}.example`;
const LOADED_FLAG = "--env-loaded";

// 임의 명령을 받으면 환경 변수 값을 출력하는 데 쓰일 수 있으므로 정해진 대상만 실행한다.
const TARGETS = {
  be: { dir: "be", command: ["pnpm", "run", "dev"], label: "BE 개발 서버" },
  fe: { dir: "fe", command: ["pnpm", "run", "dev"], label: "FE 개발 서버" },
  "db:migrate": {
    dir: "be",
    command: ["pnpm", "run", "db:migrate"],
    label: "Prisma 마이그레이션 적용",
  },
  "db:load:policies": {
    dir: "be",
    command: ["pnpm", "run", "db:load:policies"],
    label: "정책 데이터 적재",
    // --commit 같은 적재 옵션만 넘긴다. 명령 자체는 바뀌지 않는다.
    passArgs: true,
  },
  ai: {
    dir: "ai",
    command: ["uv", "run", "python", "-m", "api"],
    label: "AI 유지보수 실행 API",
    // --host·--port만 받는다(그 밖의 인자는 python -m api가 거절한다).
    passArgs: true,
  },
  "run:start": {
    dir: "be",
    command: ["pnpm", "run", "run:start"],
    label: "유지보수 실행 시작",
    // 출처 ID와 --replay <사례 ID>만 넘긴다. 먼저 pnpm --dir be run build가 필요하다.
    passArgs: true,
  },
  "db:check:local": {
    dir: ".",
    command: [process.execPath, "scripts/check-local-db.mjs"],
    label: "로컬 DB 연결 점검",
  },
};

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** `git worktree list --porcelain`의 첫 항목(메인 checkout) 경로를 돌려준다. */
export function mainCheckoutPath(porcelain) {
  const first = porcelain
    .split(/\r?\n/)
    .find((line) => line.startsWith("worktree "));
  return first ? first.slice("worktree ".length) : null;
}

/** 메인 checkout, 현재 checkout 순서로 환경 변수 파일 경로를 찾는다. 없으면 null이다. */
export function resolveEnvFile(cwd) {
  const current = git(cwd, ["rev-parse", "--show-toplevel"]).trim();
  const main = mainCheckoutPath(git(cwd, ["worktree", "list", "--porcelain"]));
  for (const root of [main, current]) {
    if (!root) continue;
    const candidate = path.join(root, ENV_FILE_NAME);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** 예시 파일에서 키 이름만 뽑는다. 주석 처리된 키는 선택 항목이다. 값은 돌려주지 않는다. */
export function exampleKeys(exampleText) {
  const required = [];
  const optional = [];
  for (const line of exampleText.split(/\r?\n/)) {
    const match = /^\s*(#\s*)?([A-Z][A-Z0-9_]*)=/.exec(line);
    if (!match) continue;
    (match[1] ? optional : required).push(match[2]);
  }
  return { required, optional };
}

function printMissingGuide(root) {
  console.error(
    `환경 변수 파일(${ENV_FILE_NAME})을 메인 checkout과 현재 checkout에서 찾지 못했습니다.`
  );
  console.error(
    `메인 checkout 루트에 ${EXAMPLE_FILE_NAME}을 복사해 ${ENV_FILE_NAME}을 만들고 값을 채우세요(사람이 직접 한다).`
  );
  const examplePath = path.join(root, EXAMPLE_FILE_NAME);
  if (!existsSync(examplePath)) return;
  const { required, optional } = exampleKeys(readFileSync(examplePath, "utf8"));
  console.error(`${EXAMPLE_FILE_NAME} 기준 키: ${required.join(", ")}`);
  if (optional.length > 0) {
    console.error(`선택 키(주석 처리됨): ${optional.join(", ")}`);
  }
}

function usage() {
  console.error(
    `사용법: node scripts/run-app.mjs <${Object.keys(TARGETS).join("|")}>`
  );
  return 1;
}

/**
 * YAKGWA_DB_NAME이 있으면 DATABASE_URL의 데이터베이스 이름만 그 값으로 바꾼 환경을 돌려준다.
 * 서비스 DB를 복사한 개발용 DB로 앱을 띄울 때 쓴다. 주소의 계정·비밀번호는 읽지도 출력하지도 않는다.
 */
export function withDatabaseName(env) {
  const name = env.YAKGWA_DB_NAME;
  if (!name) return env;
  if (!/^[a-z0-9_]{1,64}$/.test(name)) {
    throw new Error("YAKGWA_DB_NAME은 소문자·숫자·밑줄만 쓸 수 있습니다.");
  }
  const url = new URL(env.DATABASE_URL ?? "");
  url.pathname = `/${name}`;
  return { ...env, DATABASE_URL: url.toString() };
}

function run(command, cwd, env = process.env) {
  const [file, ...args] = command;
  const result = spawnSync(file, args, { cwd, stdio: "inherit", env });
  if (result.error) {
    console.error(`${file} 명령을 실행할 수 없습니다.`);
    return 1;
  }
  return result.status ?? 1;
}

function main(argv) {
  const loaded = argv[0] === LOADED_FLAG;
  const [name, ...rest] = loaded ? argv.slice(1) : argv;
  const target = Object.hasOwn(TARGETS, name ?? "") ? TARGETS[name] : null;
  if (!target || (rest.length > 0 && !target.passArgs)) return usage();

  const root = git(process.cwd(), ["rev-parse", "--show-toplevel"]).trim();
  if (loaded) {
    // node --env-file로 다시 실행된 프로세스다. 받은 환경을 그대로 자식에게 물려준다.
    return run(
      [...target.command, ...rest],
      path.join(root, target.dir),
      withDatabaseName(process.env)
    );
  }

  const envFile = resolveEnvFile(process.cwd());
  if (!envFile) {
    printMissingGuide(root);
    return 1;
  }
  console.info(`${target.label}: 환경 변수 파일 경로 ${envFile}`);
  // 셸에 이미 있는 변수가 파일 값보다 우선한다(node --env-file 동작).
  return run(
    [
      process.execPath,
      `--env-file=${envFile}`,
      SCRIPT_PATH,
      LOADED_FLAG,
      name,
      ...rest,
    ],
    root
  );
}

if (process.argv[1] === SCRIPT_PATH) {
  process.exitCode = main(process.argv.slice(2));
}
