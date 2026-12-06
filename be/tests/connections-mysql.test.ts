import { expect, test } from "vitest";
import { inspectConnections } from "./support/connections.js";

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "실제 MySQL과 하네스 연결을 확인하고, 하네스가 중단되면 503을 반환한다",
  async () => {
    const result = await inspectConnections(process.env.TEST_DATABASE_URL!);
    expect(result.connected).toEqual({
      status: 200,
      body: { mysql: "ok", harness: "ok" },
    });
    expect(result.harnessOffline).toEqual({
      status: 503,
      body: { mysql: "ok", harness: "unavailable" },
    });
  }
);
