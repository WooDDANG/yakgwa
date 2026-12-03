type ConnectionCheck = () => Promise<void>;
type ConnectionStatus = "ok" | "unavailable";

export interface ConnectionHealth {
  mysql: ConnectionStatus;
  harness: ConnectionStatus;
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
