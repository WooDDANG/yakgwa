"""정책 사본(경로 -> 내용)을 만들고 be/의 simulatePolicyFiles로 판정한다. 서비스 파일은 읽기만 한다."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
POLICIES = REPO / "data" / "policies"
SIMULATE = Path(__file__).with_name("simulate.mts")
# scaffold: 판정 엔진이 파싱에 요구하는 공통 파일(release, sources, 성분군·분류·연결, jp-reference).
# 규정(regulations/)과 품목(medications/)은 시나리오가 직접 정한다.
SKIP = ("regulations/", "medications/")


def scaffold() -> dict[str, str]:
    files = {}
    for p in sorted(POLICIES.rglob("*.json")):
        rel = p.relative_to(POLICIES).as_posix()
        if not rel.startswith(SKIP):
            files[rel] = p.read_text(encoding="utf-8")
    return files


def build_files(base_policy: dict[str, str | dict]) -> dict[str, str]:
    """scaffold + 시나리오의 base_policy.files(경로 -> JSON 객체 또는 문자열)."""
    files = scaffold()
    for path, body in base_policy.items():
        files[path] = (
            body if isinstance(body, str) else json.dumps(body, ensure_ascii=False, indent=1)
        )
    return files


def apply_changes(files: dict[str, str], changes: dict[str, str | None]) -> dict[str, str]:
    """시스템 출력(경로 -> 새 JSON 문자열, None이면 삭제)을 사본에 적용한다. 원본은 바꾸지 않는다."""
    out = dict(files)
    for path, body in changes.items():
        if body is None:
            out.pop(path, None)
        else:
            out[path] = body
    return out


def simulate(files: dict[str, str], fixtures: list[dict]) -> dict:
    """{'ok': True, 'results': [...]} 또는 {'ok': False, 'errors': [...]}."""
    proc = subprocess.run(
        ["pnpm", "exec", "tsx", str(SIMULATE)],
        cwd=REPO / "be",
        input=json.dumps({"files": files, "fixtures": fixtures}),
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
    )
    if proc.returncode != 0:
        return {"ok": False, "errors": [f"harness 실행 실패: {proc.stderr[-500:]}"]}
    return json.loads(proc.stdout.strip().splitlines()[-1])
