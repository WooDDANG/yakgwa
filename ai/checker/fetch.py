"""공식 출처 내려받기: 조건부 요청(ETag·Last-Modified)으로 바뀌지 않은 문서는 다시 받지 않는다."""

from __future__ import annotations

import time
from dataclasses import dataclass

import httpx

# 스크레이퍼임을 숨기지 않는다. 사이트가 이 이름을 막으면 우회하지 않고 알림으로 남긴다.
USER_AGENT = "yakgwa-change-checker/0.1 (+https://github.com/WooDDANG/yakgwa)"
RETRYABLE = {408, 429, 500, 502, 503, 504}


@dataclass
class FetchResult:
    url: str
    status: int | None  # HTTP 상태 코드, 연결 실패 시 None
    final_url: str = ""
    content: bytes = b""
    etag: str | None = None
    last_modified: str | None = None
    error: str | None = None
    attempts: int = 1  # 요청한 횟수(1이면 재시도 없음)

    @property
    def not_modified(self) -> bool:
        return self.status == 304

    @property
    def ok(self) -> bool:
        return self.status == 200 and not self.error


def make_client(timeout: float = 30.0) -> httpx.Client:
    return httpx.Client(
        headers={"User-Agent": USER_AGENT},
        follow_redirects=True,
        timeout=timeout,
    )


def fetch(
    client: httpx.Client,
    url: str,
    etag: str | None = None,
    last_modified: str | None = None,
    retries: int = 1,
    backoff: float = 3.0,
) -> FetchResult:
    headers = {}
    if etag:
        headers["If-None-Match"] = etag
    if last_modified:
        headers["If-Modified-Since"] = last_modified
    for attempt in range(retries + 1):
        try:
            response = client.get(url, headers=headers)
        except httpx.HTTPError as exc:
            if attempt < retries:
                time.sleep(backoff)
                continue
            error = f"{type(exc).__name__}: {exc}"[:200]
            return FetchResult(url=url, status=None, error=error, attempts=attempt + 1)
        if response.status_code in RETRYABLE and attempt < retries:
            time.sleep(backoff)
            continue
        return FetchResult(
            url=url,
            status=response.status_code,
            final_url=str(response.url),
            content=response.content if response.status_code == 200 else b"",
            etag=response.headers.get("ETag"),
            last_modified=response.headers.get("Last-Modified"),
            attempts=attempt + 1,
        )
    raise AssertionError("unreachable")
