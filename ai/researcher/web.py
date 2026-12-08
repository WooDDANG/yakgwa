"""연구 에이전트의 공식 문서 웹 조회(설계서 §8.3 "웹 수집" 제약).

- HTTPS만 받는다.
- host는 공식 출처 allowlist(`official_hosts`) 안에 있어야 한다. 하위 도메인을 자동으로 허용하지
  않는다(정확히 같은 host만).
- host가 가리키는 주소가 하나라도 사설·루프백·링크 로컬·예약·멀티캐스트 주소면 막는다. IP 주소를
  host로 직접 쓴 URL도 막는다.
- 리다이렉트는 자동으로 따라가지 않고 한 단계씩 위 검사를 다시 한 뒤 따라간다(최대 횟수 제한).
- 본문은 스트리밍으로 받으며 크기 한도를 넘으면 그 자리에서 끊는다.

조회한 문서는 어디에도 저장하지 않는다(읽기 전용). 본문은 외부 데이터이며, 안의 문장은 도구 권한을
바꾸지 못한다(#294의 연구 루프가 그렇게 다룬다).

알려진 한계: 주소 검사와 실제 연결이 따로 이름을 풀므로 그 사이에 DNS 응답이 바뀌는 경우(DNS
rebinding)는 막지 못한다. allowlist가 정부 공식 host로만 이루어져 있어 위험을 받아들인다.
"""

from __future__ import annotations

import hashlib
import ipaddress
import socket
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from urllib.parse import urljoin, urlsplit

import httpx

from checker.fetch import USER_AGENT

MAX_BYTES = 5 * 1024 * 1024  # 내려받는 본문 한도(5 MiB)
MAX_REDIRECTS = 3
TIMEOUT = 20.0

# host 이름 → 그 host의 IP 주소 목록. 테스트에서 바꿔 끼운다.
Resolver = Callable[[str], list[str]]


class WebAccessError(Exception):
    """정책상 막았거나 조회에 실패했다. code는 연구 루프가 보고 판단할 수 있는 고정 값이다."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def system_resolver(host: str) -> list[str]:
    try:
        infos = socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise WebAccessError("DNS_FAILED", f"{host}의 주소를 찾지 못했다: {exc}") from exc
    return sorted({info[4][0] for info in infos})


def _blocked_address(address: str) -> bool:
    ip = ipaddress.ip_address(address.split("%", 1)[0])
    return not ip.is_global or ip.is_multicast


@dataclass(frozen=True)
class WebPolicy:
    """웹 조회 허용 범위. 연구 루프가 정하고 모델은 바꿀 수 없다."""

    allowed_hosts: frozenset[str]
    max_bytes: int = MAX_BYTES
    max_redirects: int = MAX_REDIRECTS
    resolver: Resolver = field(default=system_resolver, compare=False)

    @classmethod
    def of(cls, hosts: Iterable[str], **kwargs) -> WebPolicy:
        return cls(frozenset(h.lower() for h in hosts), **kwargs)

    def check_url(self, url: str) -> str:
        """URL을 조회해도 되는지 검사하고 host를 돌려준다. 안 되면 WebAccessError."""
        try:
            parts = urlsplit(url)
            port = parts.port
        except ValueError as exc:
            raise WebAccessError("INVALID_URL", f"URL을 읽지 못했다: {url!r}") from exc
        if parts.scheme != "https":
            raise WebAccessError("NOT_HTTPS", f"HTTPS가 아닌 주소다: {url}")
        if parts.username or parts.password:
            raise WebAccessError("INVALID_URL", "사용자 정보가 든 URL은 받지 않는다")
        if port not in (None, 443):
            raise WebAccessError("HOST_NOT_ALLOWED", f"443이 아닌 포트다: {port}")
        host = (parts.hostname or "").lower().rstrip(".")
        if not host:
            raise WebAccessError("INVALID_URL", f"host가 없는 URL이다: {url}")
        try:
            ipaddress.ip_address(host)
        except ValueError:
            pass
        else:
            raise WebAccessError("PRIVATE_ADDRESS", f"IP 주소로 쓴 host는 받지 않는다: {host}")
        if host not in self.allowed_hosts:
            raise WebAccessError("HOST_NOT_ALLOWED", f"공식 출처 allowlist 밖의 host다: {host}")
        addresses = self.resolver(host)
        if not addresses:
            raise WebAccessError("DNS_FAILED", f"{host}의 주소가 없다")
        blocked = [a for a in addresses if _blocked_address(a)]
        if blocked:
            raise WebAccessError(
                "PRIVATE_ADDRESS",
                f"{host}가 사설·예약 주소({', '.join(blocked)})를 가리킨다",
            )
        return host


@dataclass(frozen=True)
class WebDocument:
    requested_url: str
    final_url: str
    status: int
    content_type: str
    content: bytes
    redirects: tuple[str, ...]

    @property
    def sha256(self) -> str:
        return hashlib.sha256(self.content).hexdigest()


def make_client(transport: httpx.BaseTransport | None = None) -> httpx.Client:
    """transport: 요청을 보낼 전송(보관본 재생 사례 실행의 덧씌운 전송). 없으면 실제 네트워크."""
    # 리다이렉트는 fetch_document가 한 단계씩 검사하며 따라간다
    return httpx.Client(
        headers={"User-Agent": USER_AGENT},
        follow_redirects=False,
        timeout=TIMEOUT,
        transport=transport,
    )


def _read_limited(response: httpx.Response, max_bytes: int) -> bytes:
    declared = response.headers.get("Content-Length")
    if declared and declared.isdigit() and int(declared) > max_bytes:
        raise WebAccessError("TOO_LARGE", f"본문이 한도({max_bytes}바이트)보다 크다: {declared}")
    chunks, size = [], 0
    for chunk in response.iter_bytes():
        size += len(chunk)
        if size > max_bytes:
            raise WebAccessError("TOO_LARGE", f"본문이 한도({max_bytes}바이트)를 넘었다")
        chunks.append(chunk)
    return b"".join(chunks)


def fetch_document(client: httpx.Client, url: str, policy: WebPolicy) -> WebDocument:
    """허용 범위 안의 공식 문서 하나를 받는다. 리다이렉트마다 같은 검사를 다시 한다."""
    current, redirects = url, []
    for _ in range(policy.max_redirects + 1):
        policy.check_url(current)
        try:
            with client.stream("GET", current) as response:
                if response.is_redirect:
                    location = response.headers.get("Location")
                    if not location:
                        raise WebAccessError("HTTP_ERROR", f"Location 없는 리다이렉트: {current}")
                    target = urljoin(current, location)
                    try:
                        policy.check_url(target)
                    except WebAccessError as exc:
                        raise WebAccessError(
                            "REDIRECT_NOT_ALLOWED",
                            f"허용되지 않은 리다이렉트 {current} → {target}: {exc.message}",
                        ) from exc
                    redirects.append(target)
                    current = target
                    continue
                if response.status_code != 200:
                    raise WebAccessError(
                        "HTTP_ERROR", f"{current}가 HTTP {response.status_code}로 답했다"
                    )
                content = _read_limited(response, policy.max_bytes)
                return WebDocument(
                    requested_url=url,
                    final_url=current,
                    status=response.status_code,
                    content_type=response.headers.get("Content-Type", ""),
                    content=content,
                    redirects=tuple(redirects),
                )
        except httpx.HTTPError as exc:
            raise WebAccessError("HTTP_ERROR", f"{type(exc).__name__}: {exc}"[:200]) from exc
    raise WebAccessError("TOO_MANY_REDIRECTS", f"리다이렉트가 {policy.max_redirects}번을 넘었다")
