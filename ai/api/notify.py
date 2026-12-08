"""BE 내부 알림 전송부(#187).

실행의 상태나 단계가 바뀔 때와 끝날 때 BE의 내부 경로로 "바뀌었다"는 신호를 보낸다
(contracts/README.md의 "BE 내부 알림 경로"). 본문은 `{run_id, status}`뿐이고, BE가 알림을 받으면
`GET /runs/{run_id}`로 상태·단계·실행 결과·`approvable`을 읽어 간다.

- 보내는 일은 별도 스레드가 한다. 실행 관리와 실행은 전달을 기다리지 않는다.
- 전달에 실패하면(연결 실패, 시간 초과, 5xx) 간격을 늘려 가며 몇 분 동안 다시 보내다 멈춘다.
  `400`·`401` 같은 `4xx`는 다시 보내도 같으니 멈춘다(`404`는 BE가 아직 실행을 저장하기 전일 수
  있어 `408`·`429`와 함께 다시 보낸다). 어느 쪽이든 실행 결과에는 영향이 없다. BE가 실행 ID로
  조회해 따라잡는다.
- 다시 보내기를 기다리는 동안에도 다른 알림은 막히지 않는다. 같은 실행의 새 알림이 오면
  아직 못 보낸 이전 알림은 보내지 않는다(BE는 알림마다 전체를 다시 읽으므로 최신 하나면 된다).
- `BE_INTERNAL_URL`이 없으면 만들지 않는다(`from_env`가 None). 요청마다 콜백 주소를 받지 않는다.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable

import httpx

PATH = "/internal/maintenance-runs/notifications"
TOKEN_HEADER = "x-internal-token"
# 실패한 뒤 다시 보내기까지 기다리는 초. 합쳐서 약 4분 반이다
RETRY_DELAYS = (1, 2, 5, 10, 20, 30, 60, 60, 60)
REQUEST_TIMEOUT = 5.0  # 초
CLOSE_WAIT = 10.0  # 초(끝날 때 남은 알림을 한 번씩 보내 보기를 기다리는 시간)
RETRYABLE_4XX = (404, 408, 429)  # 404: BE가 실행을 저장하기 전일 수 있다


class RunNotifier:
    def __init__(
        self,
        base_url: str,
        token: str,
        delays: tuple[float, ...] = RETRY_DELAYS,
        client: httpx.Client | None = None,
        log: Callable[[str], None] = print,
    ) -> None:
        self.url = base_url.rstrip("/") + PATH
        self.token = token
        self.delays = delays
        self._client = client or httpx.Client(timeout=REQUEST_TIMEOUT)
        self._owns_client = client is None
        self._log = log
        # 실행 ID → [상태, 지금까지 보낸 횟수, 다음에 보낼 시각(monotonic)]. 실행마다 최신 하나만
        self._pending: dict[str, list] = {}
        self._cond = threading.Condition()
        self._closing = False
        self._thread = threading.Thread(target=self._loop, name="be-notifier", daemon=True)
        self._thread.start()

    @classmethod
    def from_env(cls, base_url: str | None, token: str, **kwargs) -> RunNotifier | None:
        """BE_INTERNAL_URL이 없으면 None(알림을 보내지 않고 실행은 지금처럼 돈다).

        http(s) 주소가 아니면 ValueError.
        """
        if not base_url or not base_url.strip():
            return None
        base_url = base_url.strip()
        if not base_url.startswith(("http://", "https://")):
            raise ValueError(f"BE_INTERNAL_URL이 http(s) 주소가 아니다: {base_url!r}")
        return cls(base_url, token, **kwargs)

    def notify(self, run_id: str, status: str) -> None:
        """알림을 세운다(기다리지 않는다). 같은 실행의 못 보낸 이전 알림은 대신한다."""
        with self._cond:
            self._pending[run_id] = [status, 0, 0.0]
            self._cond.notify()

    def close(self) -> None:
        """남은 알림을 한 번씩 보내 보고 스레드를 멈춘다(다시 보내기는 하지 않는다)."""
        with self._cond:
            self._closing = True
            self._cond.notify()
        self._thread.join(CLOSE_WAIT)
        if self._owns_client and not self._thread.is_alive():
            self._client.close()

    def _loop(self) -> None:
        while True:
            with self._cond:
                while True:
                    if not self._pending:
                        if self._closing:
                            return
                        self._cond.wait()
                        continue
                    now = time.monotonic()
                    due = [
                        r for r, item in self._pending.items() if item[2] <= now or self._closing
                    ]
                    if due:
                        run_id = due[0]
                        status, attempt, _ = self._pending[run_id]
                        break
                    self._cond.wait(min(item[2] for item in self._pending.values()) - now)
            try:
                outcome = self._send(run_id, status)
            except Exception as exc:  # noqa: BLE001 - 전달 실패는 실행에 번지지 않는다
                self._log(f"BE 알림 전달 중 오류({run_id}): {type(exc).__name__}")
                outcome = "rejected"
            with self._cond:
                item = self._pending.get(run_id)
                if item is None or item[0] != status or item[1] != attempt:
                    continue  # 보내는 사이 새 알림이 이 실행의 자리를 차지했다
                if outcome == "retry" and attempt < len(self.delays) and not self._closing:
                    item[1] = attempt + 1
                    item[2] = time.monotonic() + self.delays[attempt]
                    continue
                del self._pending[run_id]
            if outcome == "retry":
                self._log(
                    f"BE 알림을 전달하지 못해 멈춘다({run_id}). BE가 실행 ID로 조회해 따라잡는다"
                )

    def _send(self, run_id: str, status: str) -> str:
        """'sent'(받음), 'rejected'(다시 보내도 같다), 'retry'."""
        try:
            response = self._client.post(
                self.url,
                json={"run_id": run_id, "status": status},
                headers={TOKEN_HEADER: self.token},
            )
        except httpx.HTTPError:
            return "retry"
        if response.is_success:
            return "sent"
        if 400 <= response.status_code < 500 and response.status_code not in RETRYABLE_4XX:
            self._log(f"BE가 알림을 받지 않았다({run_id}): HTTP {response.status_code}")
            return "rejected"
        return "retry"
