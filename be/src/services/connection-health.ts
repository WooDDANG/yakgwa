type ConnectionCheck = () => Promise<void>;
type ConnectionStatus = "ok" | "unavailable";

export interface ConnectionHealth {
  mysql: ConnectionStatus;
  harness: ConnectionStatus;
}

/** 모든 의존 서비스에 연결되어 요청을 처리할 준비가 됐는지 판정한다. */
export function isReady(health: ConnectionHealth) {
  return health.mysql === "ok" && health.harness === "ok";
}

export async function checkConnections(
  checkMysql: ConnectionCheck,
  checkHarness: ConnectionCheck
): Promise<ConnectionHealth> {
  const [mysql, harness] = await Promise.allSettled([
    checkMysql(),
    checkHarness(),
  ]);
  return {
    mysql: mysql.status === "fulfilled" ? "ok" : "unavailable",
    harness: harness.status === "fulfilled" ? "ok" : "unavailable",
  };
}
