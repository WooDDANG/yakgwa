import { spawnSync } from "node:child_process";

function checkLocalDatabase() {
  const configured = URL.parse(process.env.DATABASE_URL ?? "");
  if (
    configured?.protocol !== "mysql:" ||
    !["127.0.0.1", "localhost"].includes(configured.hostname)
  ) {
    console.error("DATABASE_URL을 로컬 MySQL 주소로 설정하세요.");
    return 1;
  }

  const published = spawnSync("docker", ["port", "yakgwa-mysql", "3306/tcp"], {
    encoding: "utf8",
  });
  const actualPort = published.stdout
    ?.split(/\r?\n/)
    .map((line) => /^127\.0\.0\.1:(\d+)$/.exec(line)?.[1])
    .find(Boolean);
  if (published.status !== 0 || !actualPort) {
    console.error(
      "yakgwa-mysql의 포트를 확인할 수 없습니다. Docker와 MySQL 컨테이너 상태를 확인하세요."
    );
    return 1;
  }

  const configuredPort = configured.port || "3306";
  const actual = new URL(configured);
  actual.hostname = "127.0.0.1";
  actual.port = actualPort;

  console.info(
    `DATABASE_URL 호스트와 포트 ${configured.hostname}:${configuredPort}`
  );
  console.info(`yakgwa-mysql 호스트와 포트 ${actual.host}`);
  if (actualPort !== configuredPort) {
    console.error(
      "포트가 다릅니다. 적재 전에 DATABASE_URL의 포트를 확인하세요."
    );
  }

  const status = spawnSync(
    "pnpm",
    ["--filter", "@yakgwa/be", "exec", "prisma", "migrate", "status"],
    { env: { ...process.env, DATABASE_URL: actual.href }, stdio: "inherit" }
  );
  if (status.error) {
    console.error("Prisma 마이그레이션 상태 명령을 실행할 수 없습니다.");
  }
  return actualPort === configuredPort ? (status.status ?? 1) : 1;
}

process.exitCode = checkLocalDatabase();
