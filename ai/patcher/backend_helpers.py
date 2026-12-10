"""실제 BE 대상 유지보수 실행의 공용 유틸, 상태 기록, 스냅샷 헬퍼."""

from __future__ import annotations

import hashlib
import subprocess
import tempfile
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from checker.capabilities import CAPABILITIES_REF
from checker.pipeline import now_utc
from core.delta_apply import DataProposal
from core.runner import ValidationResult
from core.target import DATA_DIR
from patcher.logic_plan import DATA as PLAN_DATA
from patcher.logic_plan import LogicPlan
from patcher.state import AgentState
from researcher.agent import Researcher

TARGET_DISPLAY = "."  # 결과에 적는 실제 BE 대상의 위치(저장소 루트)

# 기준 커밋의 정책 원본 사본(data/policies 폴더) → (점검 결과, 비교한 원문 스냅샷)
Collect = Callable[[Path], tuple[dict, list[dict]]]
CHECK_RESULT_LOG = "logs/check-result.json"  # 공식 출처 점검 입력이 만든 점검 결과
RESEARCH_LOG = "logs/research.json"  # 연구 에이전트의 항목별 기록
# 기준 커밋 → 그 커밋을 읽는 연구 에이전트(요청이 연구를 켰을 때만)
ResearchFactory = Callable[[str], Researcher]
# 실제 BE 대상 독립 정답을 읽는다(`patcher.truth.load_backend_truth`). 없으면 None, 형식이 틀리면
# ValueError
AnswerKey = Callable[[], dict | None]

_DATA_PLAN = LogicPlan(
    "", PLAN_DATA
)  # 계획이 없는 변경(일본 규정과 이어지지 않음)은 기존 경로를 탄다


class RunError(Exception):
    """실행 오류(기준 커밋을 찾지 못함 등). 실행 결과가 아니며 실행 API는 ERROR로 끝낸다."""


def fingerprint(files: dict[str, bytes]) -> str:
    """저장소 사본 전체의 해시."""
    digest = hashlib.sha256()
    for path, content in sorted(files.items()):
        digest.update(path.encode() + b"\0" + hashlib.sha256(content).digest())
    return digest.hexdigest()


@contextmanager
def policy_copy(base: dict[str, bytes]) -> Iterator[Path]:
    """저장소 사본의 정책 원본을 임시 폴더에 풀어 그 data/policies 폴더를 준다."""
    with tempfile.TemporaryDirectory(prefix="yakgwa-policy-") as tmp:
        for path, content in base.items():
            if path.startswith(f"{DATA_DIR}/") or path == CAPABILITIES_REF:
                out = Path(tmp) / path
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(content)
        root = Path(tmp) / DATA_DIR
        root.mkdir(parents=True, exist_ok=True)
        yield root


def resolve_commit(root: Path, revision: str) -> str:
    try:
        return subprocess.run(
            ["git", "-C", str(root), "rev-parse", "--verify", f"{revision}^{{commit}}"],
            capture_output=True,
            text=True,
            check=True,
            timeout=30,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise RunError(f"기준 커밋 {revision}을 찾지 못했다") from exc


class _Counting:
    """검증 샌드박스를 부른 횟수와 시각을 남긴다."""

    def __init__(self, validator: Any) -> None:
        self.validator = validator
        self.calls: list[tuple[str, str, ValidationResult]] = []

    def validate(self, files, format_paths=()):
        started = now_utc()
        result, formatted = self.validator.validate(files, format_paths)
        self.calls.append((started, now_utc(), result))
        return result, formatted


def effective_date(delta: dict | None) -> dict | None:
    """항목별 처리 결과와 승인 화면에 싣는 Delta v2의 시행일과 그 근거(#325)."""
    if not isinstance(delta, dict) or "effectiveDateStatus" not in delta:
        return None
    return {
        "date": delta.get("effectiveDate"),
        "status": delta.get("effectiveDateStatus"),
        "reason": delta.get("effectiveDateReason"),
    }


def _item(
    item_id: str,
    status: str,
    route: str,
    reasons: list[str],
    *,
    target_rule_id: str | None = None,
    proposal: DataProposal | None = None,
    delta: dict | None = None,
) -> dict:
    return {
        "id": item_id,
        "target_rule_id": target_rule_id,
        "status": status,
        "route": route,
        "reasons": reasons,
        "effective_date": effective_date(delta),
        "changed_files": sorted(proposal.files) if proposal else [],
        "diff": proposal.diff if proposal else "",
        "validation": proposal.validation.as_dict() if proposal and proposal.validation else None,
    }


def _change_id(index: int) -> str:
    return f"check_result/changes/{index}"


def _link_plans(state: AgentState) -> None:
    """데이터 수정안이 된 Delta를 그 계획에 잇는다(수정안 본문의 바뀐 규칙과 근거 인용)."""
    validated = {i["id"]: i for i in state.delta_results if i["status"] == "VALIDATED"}
    groups = {
        d["id"]: d.get("targetGroupId") for d in state.regulation_deltas if isinstance(d, dict)
    }
    for plan in state.logic_plans:
        if plan["branch"] != PLAN_DATA:
            continue
        for delta_id, item in validated.items():
            by_rule = item["target_rule_id"] in plan["regulation_ids"]
            by_group = groups.get(delta_id) in plan["groups"]
            if (by_rule or by_group) and delta_id not in plan["delta_ids"]:
                plan["delta_ids"].append(delta_id)


def _regulation_of(rule_id: str | None, base: dict[str, bytes]) -> str | None:
    """점검 결과의 rule_id(`<규정 ID>:<성분>`)가 가리키는 기준 커밋의 규정 ID(없으면 None)."""
    regulation = str(rule_id or "").partition(":")[0]
    if not regulation:
        return None
    suffix = f"/{regulation}.json"
    found = any(p.startswith("data/policies/regulations/") and p.endswith(suffix) for p in base)
    return regulation if found else None
