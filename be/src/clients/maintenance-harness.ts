export function createHarnessCheck(serviceUrl: string, token: string) {
  const url = new URL("/health", serviceUrl);

  return async () => {
    const response = await fetch(url, {
      headers: { "x-internal-token": token },
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    await response.body?.cancel();
    if (!response.ok) {
      throw new Error(
        `Agentic 유지보수 하네스가 HTTP ${response.status}를 반환했다`
      );
    }
  };
}
