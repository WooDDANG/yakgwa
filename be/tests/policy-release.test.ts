import request from "supertest";
import { expect, onTestFinished, test, vi } from "vitest";
import { readConfig } from "../src/config/env.js";
import { composeApp } from "../src/loaders/compose-app.js";
import type { MysqlRepository } from "../src/repositories/mysql.js";

const policyCommitSha = "a".repeat(40);
const config = readConfig({
  DATABASE_URL:
    "mysql://yakgwa@127.0.0.1:1/yakgwa?acquireTimeout=250&connectTimeout=250",
  SERVICE_ENVIRONMENT: "demo",
  POLICY_COMMIT_SHA: policyCommitSha,
  AI_SERVICE_URL: "http://127.0.0.1:1",
  AI_INTERNAL_TOKEN: "test-token",
});

function fakeRepository(
  findActiveRelease: MysqlRepository["findActiveRelease"]
) {
  return {
    findActiveRelease,
    searchMedications: async () => [],
    loadDestinationRegulations: async () => ({
      reviewedOn: "2026-12-04",
      regulations: [
        { countryCode: "JP", effectiveFrom: "2026-01-01", effectiveTo: null },
      ],
    }),
    close: async () => {},
  } as unknown as MysqlRepository;
}

function compose(repository: MysqlRepository) {
  const composed = composeApp(config, { repository });
  onTestFinished(() => composed.close());
  return composed.app;
}

const ready = { id: "release-1", policyCommitSha };

test("기동 시 정책 버전을 조회할 수 없어도 DB가 회복되면 재시작 없이 검색한다", async () => {
  let available = false;
  const app = compose(
    fakeRepository(async () => {
      if (!available) throw new Error("connection refused");
      return ready;
    })
  );

  await request(app).get("/api/medications").query({ q: "정" }).expect(503, {
    code: "POLICY_RELEASE_UNAVAILABLE",
  });
  available = true;
  await request(app)
    .get("/api/medications")
    .query({ q: "정" })
    .expect(200, { medications: [] });
  await request(app)
    .get("/internal/health/policy-release")
    .set("x-internal-token", "test-token")
    .expect(200, { status: "ready", releaseId: "release-1", policyCommitSha });
});

test("정책 버전 불일치는 한 번 확인되면 유지된다", async () => {
  let release = { id: "release-0", policyCommitSha: "b".repeat(40) };
  const app = compose(fakeRepository(async () => release));

  await request(app).get("/api/countries").expect(503);
  release = ready;
  await request(app).get("/api/countries").expect(503);
  await request(app)
    .get("/internal/health/policy-release")
    .set("x-internal-token", "test-token")
    .expect(503, { status: "mismatch" });
});

test("준비된 정책 버전은 이후 DB 오류와 관계없이 유지된다", async () => {
  let available = true;
  const app = compose(
    fakeRepository(async () => {
      if (!available) throw new Error("connection refused");
      return ready;
    })
  );

  await request(app).get("/api/countries").expect(200);
  available = false;
  await request(app).get("/api/countries").expect(200);
});

test("동시에 들어온 요청은 진행 중인 정책 버전 확인 하나를 함께 기다린다", async () => {
  let calls = 0;
  let fail = true;
  const app = compose(
    fakeRepository(async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (fail) throw new Error("connection refused");
      return ready;
    })
  );
  await request(app).get("/api/countries").expect(503);
  const before = calls;
  fail = false;

  await Promise.all(
    Array.from({ length: 5 }, () =>
      request(app).get("/api/countries").expect(200)
    )
  );
  expect(calls - before).toBe(1);
});

test("활성 정책 버전이 없으면 커밋 불일치와 구분해 드러낸다", async () => {
  const app = compose(fakeRepository(async () => null));

  await request(app).get("/api/countries").expect(503);
  await request(app)
    .get("/internal/health/policy-release")
    .set("x-internal-token", "test-token")
    .expect(503, { status: "no_active_release" });
});

test("정책 버전 확인 중 DB 오류는 원인을 로그로 남긴다", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  onTestFinished(() => warn.mockRestore());
  const cause = new Error("connection refused");
  const app = compose(
    fakeRepository(async () => {
      throw cause;
    })
  );

  await request(app).get("/api/countries").expect(503);
  expect(warn).toHaveBeenCalledWith(expect.any(String), cause);
});

test("목적지 목록은 정책 버전 검토일에 시행 중인 규정의 나라만 정렬해 보여 준다", async () => {
  const app = compose({
    ...fakeRepository(async () => ready),
    loadDestinationRegulations: async () => ({
      reviewedOn: "2026-12-04",
      regulations: [
        { countryCode: "US", effectiveFrom: "2026-01-01", effectiveTo: null },
        {
          countryCode: "JP",
          effectiveFrom: "2020-01-01",
          effectiveTo: "2026-12-04",
        },
        { countryCode: "JP", effectiveFrom: "2027-01-01", effectiveTo: null },
        { countryCode: "SG", effectiveFrom: "2027-01-01", effectiveTo: null },
        {
          countryCode: "TH",
          effectiveFrom: "2020-01-01",
          effectiveTo: "2026-12-03",
        },
      ],
    }),
  } as MysqlRepository);

  const response = await request(app).get("/api/countries").expect(200);
  expect(
    response.body.destinations.map(({ code }: { code: string }) => code)
  ).toEqual(["JP", "US"]);
});
