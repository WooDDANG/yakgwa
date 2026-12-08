"""Agentic 유지보수 하네스의 유지보수 실행 API(#26 2단계).

실행: uv run python -m api(기본 127.0.0.1, 포트는 AI_PORT 또는 8000, 내부망 전용)

- BE의 내부 HTTP 계약을 따른다. 모든 요청(헬스 체크 포함)은 x-internal-token 헤더에
  BE와 같은 내부 토큰(AI_INTERNAL_TOKEN)을 담아야 한다. BE의 하네스 연결 점검(#18)이
  이 헤더로 GET /health를 부른다.
- 브라우저의 테스트용 FE는 개발 환경에서만 AI_CORS_ORIGINS에 적은 주소로 허용한다.
- 요청과 결과의 형식은 저장소 루트 contracts/의 JSON Schema가 정한다.
"""

from __future__ import annotations

import hmac
import json
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse, Response

from api.planning import InputError, plan_request
from api.runs import (
    ArtifactMissing,
    Busy,
    Duplicate,
    NoProposal,
    RunErrored,
    RunManager,
    RunNotFinished,
    UnknownRun,
)
from api.worker import run_config
from checker.store import SnapshotStore, is_sha256
from core.contracts import contract_validator
from patcher import SCENARIOS
from patcher.truth import truth_for

TOKEN_HEADER = "x-internal-token"  # BE가 하네스를 부를 때 쓰는 헤더(be/src/clients)
WATCH_SECONDS = 5  # 제한 시간 감시 주기
SNAPSHOT_TYPES = {"html": "text/html", "pdf": "application/pdf"}  # 원문 형식별 Content-Type


def scenario_list() -> list[dict]:
    items = []
    for path in sorted(SCENARIOS.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        items.append(
            {
                "id": data["id"],
                "title": data["title"],
                "expect": data["expect"],
                "hypothetical": bool(data.get("hypothetical")),
                "basis": data.get("basis", ""),
                "has_answer_key": truth_for(data["id"]) is not None,
            }
        )
    return items


def create_app(
    manager: RunManager,
    token: str,
    cors_origins: list[str] | None = None,
    watch: bool = True,
    snapshots: SnapshotStore | None = None,
) -> FastAPI:
    if not token:
        raise ValueError("내부 토큰(AI_INTERNAL_TOKEN)이 없다")
    request_validator = contract_validator("patch-request")

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        stop = threading.Event()

        def watchdog() -> None:
            while not stop.wait(WATCH_SECONDS):
                manager.reap()

        if watch:
            threading.Thread(target=watchdog, name="run-watchdog", daemon=True).start()
        try:
            yield
        finally:
            stop.set()
            manager.close()  # 진행 중인 실행의 프로세스와 검증 컨테이너를 멈춘다

    def authorized(x_internal_token: str | None = Header(default=None)) -> None:
        if x_internal_token is None or not hmac.compare_digest(
            x_internal_token.encode(), token.encode()
        ):
            raise HTTPException(401, f"내부 토큰({TOKEN_HEADER})이 없거나 틀렸다")

    # 토큰 검사는 앱의 모든 라우트에 건다(라우트마다 적다 빠뜨리지 않게). FastAPI가 기본으로 여는
    # 문서(/docs, /redoc, /openapi.json)는 이 검사를 받지 않으므로 끈다. 형식은 contracts/를 본다.
    app = FastAPI(
        title="Yakgwa Agentic 유지보수 하네스",
        version="0.2.0",
        lifespan=lifespan,
        dependencies=[Depends(authorized)],
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    if cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=cors_origins,
            allow_methods=["GET", "POST"],
            allow_headers=[TOKEN_HEADER, "Content-Type"],
        )

    @app.get("/health")
    def health() -> dict:
        """BE의 하네스 연결 점검(#18)이 부른다.

        토큰까지 맞아야 200이므로 토큰이 어긋나도 점검에 드러난다.
        """
        return {"status": "ok"}

    @app.get("/scenarios")
    def scenarios() -> list[dict]:
        return scenario_list()

    @app.post("/runs", status_code=202)
    async def start_run(request: Request):
        try:
            body = await request.json()
        except ValueError as exc:
            raise HTTPException(422, "본문이 JSON이 아니다") from exc
        errors = [
            f"{'/'.join(map(str, e.absolute_path)) or '(본문)'}: {e.message}"
            for e in request_validator.iter_errors(body)
        ]
        if errors:
            detail = {"detail": "요청이 계약(PatchRequest)에 맞지 않는다", "errors": errors[:20]}
            return JSONResponse(detail, status_code=422)
        try:
            # 없는 시나리오·공식 출처, 형식이 틀린 변경 목록, 데모 대상을 가리키는 운영 요청을
            # 미리 막는다
            plan_request(body)
        except (InputError, ValueError, KeyError, TypeError, AttributeError) as exc:
            raise HTTPException(422, str(exc)) from exc
        try:
            return manager.start(body)
        except Busy as exc:
            detail = {"detail": str(exc), "running_run_id": exc.running}
            return JSONResponse(detail, status_code=409)
        except Duplicate as exc:
            raise HTTPException(409, f"같은 실행 ID가 이미 있다: {exc}") from exc

    @app.get("/runs/{run_id}")
    def run_status(run_id: str) -> dict:
        try:
            return manager.status(run_id)
        except UnknownRun as exc:
            raise HTTPException(404, "그런 유지보수 실행이 없다") from exc

    def output(run_id: str, name: str) -> Path:
        """산출물 경로. 접근 규칙은 RunManager가 정하고, 여기서는 HTTP 상태 코드로만 옮긴다."""
        try:
            return manager.artifact(run_id, name)
        except UnknownRun as exc:
            raise HTTPException(404, "그런 유지보수 실행이 없다") from exc
        except RunNotFinished as exc:
            raise HTTPException(409, str(exc)) from exc
        except (RunErrored, NoProposal, ArtifactMissing) as exc:
            raise HTTPException(404, str(exc)) from exc

    @app.get("/runs/{run_id}/proposal")
    def proposal(run_id: str) -> JSONResponse:
        path = output(run_id, "proposal.json")
        return JSONResponse(json.loads(path.read_text(encoding="utf-8")))

    @app.get("/runs/{run_id}/diff")
    def diff(run_id: str) -> PlainTextResponse:
        text = output(run_id, "patch.diff").read_text(encoding="utf-8")
        return PlainTextResponse(text, media_type="text/x-diff; charset=utf-8")

    @app.get("/runs/{run_id}/report")
    def report(run_id: str) -> PlainTextResponse:
        """변경 보고서(Markdown). 수정안이 없는 실행 결과에도 있다."""
        text = output(run_id, "report.md").read_text(encoding="utf-8")
        return PlainTextResponse(text, media_type="text/markdown; charset=utf-8")

    @app.get("/snapshots/{sha256}")
    def snapshot(sha256: str) -> Response:
        """원문 스냅샷(ADR-0006)을 해시로 읽기 전용으로 내준다.

        해시는 수정안의 `snapshots[].new_hash`나 Delta v2 근거의 `snapshotSha256` 같은 원문
        SHA-256이다. 해시 형식(소문자 16진수 64자)이 아니면 저장소를 읽지 않고 거절한다.
        """
        if not is_sha256(sha256):
            raise HTTPException(422, "해시는 소문자 16진수 64자(SHA-256)여야 한다")
        # 설정은 요청마다 읽는다(서버 설정의 스냅샷 폴더, 요청 본문으로는 바꿀 수 없다)
        store = snapshots or SnapshotStore(run_config().snapshot_dir)
        found = store.find_raw(sha256)
        if found is None:
            raise HTTPException(404, "그 해시의 원문 스냅샷이 없다")
        raw, ext = found
        # 수집한 외부 원문이므로 브라우저가 실행하거나 형식을 추측하지 못하게 한다
        # (PDF는 브라우저 뷰어가 sandbox CSP에서 열리지 않아 HTML에만 sandbox를 건다)
        headers = {"X-Content-Type-Options": "nosniff"}
        if ext != "pdf":
            headers["Content-Security-Policy"] = "sandbox"
        return Response(
            raw, media_type=SNAPSHOT_TYPES.get(ext, "application/octet-stream"), headers=headers
        )

    return app
