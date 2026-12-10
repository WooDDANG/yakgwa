import request from "supertest";
import { expect, onTestFinished, test } from "vitest";
import { readConfig } from "../src/config/env.js";
import { composeApp } from "../src/loaders/compose-app.js";
import type { MysqlRepository } from "../src/repositories/mysql.js";

const config = readConfig({
  DATABASE_URL:
    "mysql://yakgwa@127.0.0.1:1/yakgwa?acquireTimeout=250&connectTimeout=250",
  AI_SERVICE_URL: "http://127.0.0.1:1",
  AI_INTERNAL_TOKEN: "test-token",
});

test("현재 정책을 고정하지 않아, 적재·갱신·장애가 재시작 없이 다음 요청에 드러난다", async () => {
  let stateHash: string | null | Error = new Error("connection refused");
  const current = async () => {
    if (stateHash instanceof Error) throw stateHash;
    return stateHash;
  };
  const { app, close } = composeApp(config, {
    repository: {
      findCurrentStateHash: current,
      loadDestinations: async () => ((await current()) ? [stateHash] : null),
      close: async () => {},
    } as unknown as MysqlRepository,
  });
  onTestFinished(() => close());
  const health = () =>
    request(app)
      .get("/internal/health/policy-release")
      .set("x-internal-token", "test-token");

  await health().expect(503, { status: "unavailable" });
  stateHash = null;
  await health().expect(503, { status: "no_active_release" });
  await request(app)
    .get("/api/countries")
    .expect(503, { code: "POLICY_RELEASE_UNAVAILABLE" });

  for (const next of ["JP", "US"]) {
    stateHash = next;
    await health().expect(200, {
      status: "ready",
      releaseId: next,
      policyCommitSha: next,
    });
    const response = await request(app).get("/api/countries").expect(200);
    expect(response.body.destinations).toMatchObject([{ code: next }]);
  }
});
