import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";

const environment = {
  ...process.env,
  // 기동 때 정책 버전을 확인하려고 DB에 접속한다. 닿지 않는 DB를 기다리다 종료가 늦어지지 않게 제한을 짧게 둔다.
  DATABASE_URL:
    "mysql://yakgwa@127.0.0.1:1/yakgwa?acquireTimeout=250&connectTimeout=250",
  AI_SERVICE_URL: "http://127.0.0.1:8000",
  AI_INTERNAL_TOKEN: "test-token",
};

async function expectHealthy(overrides = {}) {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));

  const server = spawn(process.execPath, ["dist/server.js"], {
    env: { ...environment, ...overrides, BE_PORT: String(port) },
    stdio: "ignore",
  });
  const exited = once(server, "close");
  try {
    const url = `http://127.0.0.1:${port}/health`;
    const deadline = Date.now() + 4000;
    while (server.exitCode === null && Date.now() < deadline) {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(500),
      }).catch(() => null);
      if (response) {
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { status: "ok" });
        return;
      }
      await setTimeout(50);
    }
    assert.fail("빌드한 서버가 헬스체크에 응답하지 않았습니다");
  } finally {
    server.kill();
    await exited;
  }
}

test("빌드한 서버는 유효한 설정으로 기동한다", { timeout: 6000 }, () =>
  expectHealthy()
);

const productionEnvironment = {
  NODE_ENV: "production",
  TRUST_PROXY_HOPS: "1",
  AI_INTERNAL_TOKEN: "p".repeat(32),
  ASSESSMENT_SESSION_SECRET: "s".repeat(32),
};

test(
  "빌드한 서버는 운영 필수값을 갖춘 운영 설정으로 기동한다",
  { timeout: 6000 },
  () => expectHealthy(productionEnvironment)
);

function startRejected(overrides) {
  const result = spawnSync(process.execPath, ["dist/server.js"], {
    env: { ...environment, ...overrides },
    encoding: "utf8",
    timeout: 4000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  return result.stderr;
}

test("운영 환경에서는 프록시 신뢰 단계를 설정하지 않으면 기동하지 않는다", () => {
  const withoutHops = { ...productionEnvironment };
  delete withoutHops.TRUST_PROXY_HOPS;
  assert.match(startRejected(withoutHops), /TRUST_PROXY_HOPS/);
});

test("운영 환경에서는 프록시 신뢰 단계가 0이면 기동하지 않는다", () => {
  const stderr = startRejected({
    ...productionEnvironment,
    TRUST_PROXY_HOPS: "0",
  });
  assert.match(stderr, /TRUST_PROXY_HOPS/);
});

test("운영 환경에서는 32자 미만 내부 토큰으로 기동하지 않는다", () => {
  const shortToken = "short-internal-token";
  const stderr = startRejected({
    ...productionEnvironment,
    AI_INTERNAL_TOKEN: shortToken,
  });
  assert.match(stderr, /AI_INTERNAL_TOKEN/);
  assert.ok(!stderr.includes(shortToken));
});

test("운영 환경에서는 .env.example의 예시 내부 토큰으로 기동하지 않는다", () => {
  const exampleToken = "replace-with-local-shared-secret";
  const stderr = startRejected({
    ...productionEnvironment,
    AI_INTERNAL_TOKEN: exampleToken,
  });
  assert.match(stderr, /AI_INTERNAL_TOKEN/);
  assert.ok(!stderr.includes(exampleToken));
});

test("빌드한 서버는 호스트가 없는 DATABASE_URL로 시작할 수 없다", () => {
  const invalidUrl = "mysql:invalid-database-url";
  const stderr = startRejected({ DATABASE_URL: invalidUrl });
  assert.match(stderr, /DATABASE_URL/);
  assert.ok(!stderr.includes(invalidUrl));
});
