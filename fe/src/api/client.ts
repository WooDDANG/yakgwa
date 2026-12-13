// 루트 .env의 VITE_API_BASE_URL을 쓰며, 없으면 같은 출처의 /api로 요청한다.
const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? "/api";

/** API 경로(`/maintenance-runs/...`)에 기준 주소를 붙인 주소. 새 탭으로 열 링크에 쓴다. */
export function apiUrl(path: string) {
  return `${API_BASE_URL}${path}`;
}

export class ApiError extends Error {
  readonly status: number;
  /** BE 오류 응답 본문의 code(예: `UNSUPPORTED_MEDICATION`). 없으면 undefined. */
  readonly code: string | undefined;
  /** 오류 본문에 code와 함께 실린 상세 값(예: `activePolicyVersion`). 없으면 빈 객체. */
  readonly details: Readonly<Record<string, unknown>>;

  constructor(
    status: number,
    code?: string,
    details: Record<string, unknown> = {}
  ) {
    super(`API 요청이 HTTP ${status}${code ? ` ${code}` : ""}로 실패했습니다.`);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * 화면이 안내 문구를 고를 때 쓰는 API 실패 종류.
 * - invalid-request: 요청 형식 오류(400)
 * - not-found: 요청한 리소스가 없음(404)
 * - too-large: 요청 본문이 너무 큼(413)
 * - unavailable: 활성 정책 버전·판정 세션·조회 기록 저장소를 사용할 수 없음(503)
 * - unreachable: BE에 닿지 못함(연결 실패, 프록시의 502·504)
 * - unexpected: 그 밖의 실패
 */
export type ApiFailure =
  | "invalid-request"
  | "not-found"
  | "too-large"
  | "unavailable"
  | "unreachable"
  | "unexpected";

export function classifyApiFailure(error: unknown): ApiFailure {
  if (error instanceof ApiError) {
    if (error.status === 400) return "invalid-request";
    if (error.status === 404) return "not-found";
    if (error.status === 413) return "too-large";
    if (error.status === 503) return "unavailable";
    if (error.status === 502 || error.status === 504) return "unreachable";
    return "unexpected";
  }
  // fetch는 서버에 연결하지 못하면 TypeError로 실패한다.
  if (error instanceof TypeError) return "unreachable";
  return "unexpected";
}

async function apiError(response: Response) {
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && "code" in body) {
      const { code, ...details } = body as Record<string, unknown>;
      return new ApiError(
        response.status,
        typeof code === "string" ? code : undefined,
        details
      );
    }
  } catch {
    // 프록시가 보낸 HTML 같은 JSON이 아닌 오류 본문은 code 없이 처리한다.
  }
  return new ApiError(response.status);
}

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
};

async function request(
  path: string,
  { method = "GET", body, signal }: RequestOptions = {}
) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    throw await apiError(response);
  }
  return response;
}

export async function getJson<T>(path: string, signal?: AbortSignal) {
  return (await (await request(path, { signal })).json()) as T;
}

export async function postJson<T>(path: string, body: unknown) {
  return (await (await request(path, { method: "POST", body })).json()) as T;
}

export async function patchJson<T>(path: string, body: unknown) {
  return (await (await request(path, { method: "PATCH", body })).json()) as T;
}

/** 본문 없는 응답(204)을 돌려주는 POST. 로그아웃에 쓴다. */
export async function postAction(path: string) {
  await request(path, { method: "POST" });
}

export async function deleteResource(path: string) {
  await request(path, { method: "DELETE" });
}
