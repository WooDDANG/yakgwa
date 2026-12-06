// 루트 .env의 VITE_API_BASE_URL을 쓰며, 없으면 같은 출처의 /api로 요청한다.
const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? "/api";

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`API 요청이 HTTP ${status}로 실패했습니다.`);
    this.name = "ApiError";
    this.status = status;
  }
}

/**
 * 화면이 안내 문구를 고를 때 쓰는 API 실패 종류.
 * - invalid-request: 요청 형식 오류(400)
 * - not-found: 요청한 리소스가 없음(404)
 * - unavailable: 활성 정책 버전을 사용할 수 없음(503 `POLICY_RELEASE_UNAVAILABLE`)
 * - unreachable: BE에 닿지 못함(연결 실패, 프록시의 502·504)
 * - unexpected: 그 밖의 실패
 */
export type ApiFailure =
  | "invalid-request"
  | "not-found"
  | "unavailable"
  | "unreachable"
  | "unexpected";

export function classifyApiFailure(error: unknown): ApiFailure {
  if (error instanceof ApiError) {
    if (error.status === 400) return "invalid-request";
    if (error.status === 404) return "not-found";
    if (error.status === 503) return "unavailable";
    if (error.status === 502 || error.status === 504) return "unreachable";
    return "unexpected";
  }
  // fetch는 서버에 연결하지 못하면 TypeError로 실패한다.
  if (error instanceof TypeError) return "unreachable";
  return "unexpected";
}

export async function getJson<T>(path: string, signal?: AbortSignal) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: { Accept: "application/json" },
    signal,
  });
  if (!response.ok) throw new ApiError(response.status);
  return (await response.json()) as T;
}
