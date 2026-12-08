"""보관본 재생 수집(#370): 공식 URL에 접속하지 않고 폴더의 보관본을 공식 페이지로 돌려준다.

`<폴더>/<출처 ID>.html` 또는 `.pdf`(`.gz` 압축 가능)가 그 출처의 응답이다. 폴더에 없는 주소는
404다. 조건부 요청 헤더가 없으므로 304는 나오지 않는다.
"""

from __future__ import annotations

import gzip
from pathlib import Path

import httpx

from checker.config import Source


def _archive(folder: Path, source_id: str) -> bytes | None:
    for name in (f"{source_id}.html", f"{source_id}.pdf"):
        if (folder / name).is_file():
            return (folder / name).read_bytes()
        if (folder / f"{name}.gz").is_file():
            return gzip.decompress((folder / f"{name}.gz").read_bytes())
    return None


def replay_client(folder: Path, sources: list[Source]) -> httpx.Client:
    """출처 주소로 온 요청에 보관본을 답하는 클라이언트(네트워크를 쓰지 않는다)."""
    return _client(lambda source_id: _archive(folder, source_id), sources)


def pages_client(pages: dict[str, Path], sources: list[Source]) -> httpx.Client:
    """출처 ID → 보관본 파일로 정한 판을 답하는 클라이언트(보관본 재생 사례, 네트워크 없음).

    목록에 없는 출처의 주소는 404다.
    """

    def content_of(source_id: str) -> bytes | None:
        return pages[source_id].read_bytes() if source_id in pages else None

    return _client(content_of, sources)


def _client(content_of, sources: list[Source]) -> httpx.Client:
    # httpx는 요청 주소의 비ASCII 글자와 공백을 퍼센트 인코딩하므로 양쪽을 같은 모양으로 맞춘다
    by_url = {str(httpx.URL(source.url)): source.id for source in sources}

    def handler(request: httpx.Request) -> httpx.Response:
        source_id = by_url.get(str(request.url))
        content = content_of(source_id) if source_id else None
        if content is None:
            return httpx.Response(404)
        return httpx.Response(200, content=content)

    return httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=True)


class OverlayTransport(httpx.BaseTransport):
    """정한 주소에는 보관본 파일을 답하고, 나머지 주소는 실제 전송으로 넘긴다.

    보관본 재생 사례 실행에서 연구 에이전트의 웹 조회가 재생한 출처의 주소를 물으면 실제 사이트 대신
    재생한 새 판을 읽게 한다(점검과 연구가 같은 원문을 본다).
    """

    def __init__(self, pages: dict[str, Path], fallback: httpx.BaseTransport) -> None:
        self._pages = {str(httpx.URL(url)): path for url, path in pages.items()}
        self._fallback = fallback

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        path = self._pages.get(str(request.url))
        if path is None:
            return self._fallback.handle_request(request)
        kind = "application/pdf" if ".pdf" in path.suffixes else "text/html; charset=utf-8"
        return httpx.Response(200, content=path.read_bytes(), headers={"Content-Type": kind})

    def close(self) -> None:
        self._fallback.close()
