"""BE 내부 알림 전송부(#187).

실행의 상태나 단계가 바뀔 때와 끝날 때 BE의 내부 경로로 "바뀌었다"는 신호를 보낸다
(contracts/README.md의 "BE 내부 알림 경로"). 본문은 `{run_id, status}`뿐이고, BE가 알림을 받으면
`GET /runs/{run_id}`로 상태·단계·실행 결과·`approvable`을 읽어 간다.

- 보내는 일은 별도 스레드가 한다. 실행 관리와 실행은 전달을 기다리지 않는다.
- 전달에 실패하면(연결 실패, 시간 초과, 5xx) 간격을 늘려 가며 몇 분 동안 다시 보내다 멈춘다.
  `4xx`는 다시 보내도 같으니 멈춘다. 어느 쪽이든 실행 결과에는 영향이 없다. BE가 실행 ID로
  조회해 따라잡는다.
- 같은 실행의 새 알림이 오면 아직 못 보낸 이전 알림은 보내지 않는다(BE는 알림마다 전체를 다시
  읽으므로 최신 하나면 된다).
- `BE_INTERNAL_URL`이 없으면 만들지 않는다(`from_env`가 None). 요청마다 콜백 주소를 받지 않는다.
"""

from __future__ import annotations

import queue
import threading
from collections.abc import Callable

import httpx

PATH = "/internal/maintenance-runs/notifications"
TOKEN_HEADER = "x-internal-token"
# 실패한 뒤 다시 보내기까지 기다리는 초. 합쳐서 약 4분 반이다
RETRY_DELAYS = (1, 2, 5, 10, 20, 30, 60, 60, 60)
REQUEST_TIMEOUT = 5.0  # 초
CLOSE_WAIT = 5.0  # 초(끝날 때 남은 알림을 한 번씩 보내 보기를 기다리는 시간)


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
        self._queue: queue.Queue[tuple[str, str, int] | None] = queue.Queue()
        self._latest: dict[str, int] = {}  # 실행 ID → 가장 새 알림의 번호
        self._seq = 0
        self._lock = threading.Lock()
        self._closing = threading.Event()
        self._thread = threading.Thread(target=self._loop, name="be-notifier", daemon=True)
        self._thread.start()

    @classmethod
    def from_env(cls, base_url: str | None, token: str, **kwargs) -> RunNotifier | None:
        """BE_INTERNAL_URL이 없으면 None(알림을 보내지 않고 실행은 지금처럼 돈다)."""
        return cls(base_url, token, **kwargs) if base_url and base_url.strip() else None

    def notify(self, run_id: str, status: str) -> None:
        """알림을 줄에 세운다(기다리지 않는다)."""
        with self._lock:
            self._seq += 1
            self._latest[run_id] = self._seq
            self._queue.put((run_id, status, self._seq))

    def close(self) -> None:
        """남은 알림을 한 번씩 보내 보고 스레드를 멈춘다(다시 보내기는 하지 않는다)."""
        self._closing.set()
        self._queue.put(None)
        self._thread.join(CLOSE_WAIT)
        if self._owns_client:
            self._client.close()

    def _loop(self) -> None:
        while (item := self._queue.get()) is not None:
            run_id, status, seq = item
            try:
                self._deliver(run_id, status, seq)
            except Exception as exc:  # noqa: BLE001 - 전달 실패는 실행에 번지지 않는다
                self._log(f"BE 알림 전달 중 오류({run_id}): {type(exc).__name__}")

    def _superseded(self, run_id: str, seq: int) -> bool:
        with self._lock:
            return self._latest.get(run_id) != seq

    def _deliver(self, run_id: str, status: str, seq: int) -> None:
        attempts = len(self.delays) + 1
        for attempt in range(attempts):
            if self._superseded(run_id, seq):
                return
            outcome = self._send(run_id, status)
            if outcome in ("sent", "rejected"):
                return
            if attempt == len(self.delays) or self._closing.is_set():
                break
            if self._closing.wait(self.delays[attempt]):
                break
        self._log(f"BE 알림을 전달하지 못해 멈춘다({run_id}). BE가 실행 ID로 조회해 따라잡는다")

    def _send(self, run_id: str, status: str) -> str:
        """'sent'(받음), 'rejected'(4xx: 다시 보내도 같다), 'retry'."""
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
        if 400 <= response.status_code < 500:
            self._log(f"BE가 알림을 받지 않았다({run_id}): HTTP {response.status_code}")
            return "rejected"
        return "retry"
