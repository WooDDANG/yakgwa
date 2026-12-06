import { expect, test } from "vitest";
import { inspectConnections } from "./support/connections.js";

test("MySQL에 연결할 수 없어도 하네스의 연결 상태를 확인한다", async () => {
  const result = await inspectConnections(
    "mysql://yakgwa@127.0.0.1:1/yakgwa?acquireTimeout=250&connectTimeout=250"
  );
  expect(result.connected).toEqual({
    status: 503,
    body: { mysql: "unavailable", harness: "ok" },
  });
  expect(result.harnessOffline).toEqual({
    status: 503,
    body: { mysql: "unavailable", harness: "unavailable" },
  });
});
