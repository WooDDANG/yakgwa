import { vi } from "vitest";

// 테스트는 네트워크 경계(fetch)만 모킹하고 화면은 실제로 렌더링한다.
// 경로는 "GET /api/medications/:medicationId"처럼 메서드와 경로 패턴으로 등록한다.

export type ApiRequest = {
  method: string;
  url: URL;
  params: Record<string, string>;
  body: unknown;
};

type Handler = (request: ApiRequest) => Response | Promise<Response>;

export const fetchMock = vi.fn<typeof fetch>();
const handlers = new Map<string, Handler>();

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const japan = { code: "JP", code3: "JPN", name: "일본" };
export const korea = { code: "KR", code3: "KOR", name: "대한민국" };

function matchRoute(route: string, method: string, pathname: string) {
  const [routeMethod, routePath] = route.split(" ");
  if (routeMethod !== method) return null;
  const routeParts = routePath.split("/");
  const pathParts = pathname.split("/");
  if (routeParts.length !== pathParts.length) return null;

  const params: Record<string, string> = {};
  for (const [index, part] of routeParts.entries()) {
    if (part.startsWith(":")) {
      params[part.slice(1)] = decodeURIComponent(pathParts[index]);
    } else if (part !== pathParts[index]) {
      return null;
    }
  }
  return params;
}

export function onApi(route: string, handler: Handler) {
  handlers.set(route, handler);
}

/** 각 테스트 전에 기본 응답(지원 국가: 일본, 조회 기록 없음)으로 초기화한다. */
export function resetApiMock() {
  handlers.clear();
  fetchMock.mockReset();
  onApi("GET /api/countries", () =>
    jsonResponse({ origin: korea, destinations: [japan] })
  );
  onApi("GET /api/assessments/history", () =>
    jsonResponse({ histories: [], nextCursor: null })
  );
  fetchMock.mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    for (const [route, handler] of handlers) {
      const params = matchRoute(route, method, url.pathname);
      if (params) {
        const body =
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        return handler({ method, url, params, body });
      }
    }
    throw new Error(`모킹하지 않은 요청입니다: ${method} ${url.pathname}`);
  });
}

/** 지정한 경로로 보낸 요청 목록 */
export function requestsTo(route: string): ApiRequest[] {
  return fetchMock.mock.calls.flatMap(([input, init]) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    const params = matchRoute(route, method, url.pathname);
    if (!params) return [];
    const body =
      typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    return [{ method, url, params, body }];
  });
}
