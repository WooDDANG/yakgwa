"""Agentic 유지보수 하네스의 유지보수 실행 API(#26 2단계).

실행: uv run python -m patcher serve(기본 127.0.0.1, 포트는 AI_PORT 또는 8000, 내부망 전용)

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
from fastapi.responses import JSONResponse, PlainTextResponse
from jsonschema import Draft202012Validator
from referencing import Registry, Resource

from patcher.proposal import HAS_PROPOSAL, STATUS_KO
from patcher.runs import Busy, Duplicate, RunManager, UnknownRun
from patcher.target import REPO
from patcher.truth import truth_for
from patcher.worker import SCENARIOS, UNSUPPORTED, InputError, resolve_input

CONTRACTS = REPO / "contracts"
TOKEN_HEADER = "x-internal-token"  # BE가 하네스를 부를 때 쓰는 헤더(be/src/clients)
WATCH_SECONDS = 5  # 제한 시간 감시 주기


def contract_validator(name: str) -> Draft202012Validator:
    """contracts/의 스키마 하나로 검증하는 검증기(스키마끼리의 $ref도 푼다)."""
    schemas = [
        json.loads(path.read_text(encoding="utf-8"))
        for path in sorted(CONTRACTS.glob("*.schema.json"))
    ]
    registry = Registry().with_resources(
        (schema["$id"], Resource.from_contents(schema)) for schema in schemas
    )
    schema = next(s for s in schemas if s["$id"] == f"urn:yakgwa:contract:{name}")
    return Draft202012Validator(schema, registry=registry)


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
        kind = body["input"]["kind"]
        if kind in UNSUPPORTED:
            raise HTTPException(501, UNSUPPORTED[kind])
        try:
            resolve_input(body["input"])  # 없는 시나리오, 형식이 틀린 변경 목록을 미리 막는다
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
        """끝난 실행의 결과 파일. 아직 끝나지 않았으면 409, 끝났는데 그 파일이 없으면 404.

        변경 보고서는 끝난 실행(DONE)마다 있고, 수정안(proposal.json, patch.diff)은 실행 결과가
        검증 통과나 검증 실패일 때만 있다(용어집).
        """
        run = run_status(run_id)
        if run["status"] in ("QUEUED", "RUNNING"):
            raise HTTPException(409, f"실행이 아직 끝나지 않았다({run['status']})")
        if run["status"] == "ERROR":
            raise HTTPException(404, "실행 오류로 끝난 실행에는 변경 보고서와 수정안이 없다")
        if name != "report.md" and run["result"] not in HAS_PROPOSAL:
            result = STATUS_KO[run["result"]]
            raise HTTPException(
                404, f"수정안이 없는 실행 결과다({result}). 수정안은 검증 통과와 검증 실패에만 있다"
            )
        path = manager.output_folder(run_id) / name
        if not path.is_file():
            raise HTTPException(404, f"결과 파일이 없다: {name}")
        return path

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

    return app
