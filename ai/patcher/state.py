"""유지보수 실행 상태와 검증 시도 기록."""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field


@dataclass
class AgentState:
    """실행 하나의 상태(계획서 6.3절 AgentState). 수정안 파일에 그대로 남는다."""

    run_id: str
    goal: str
    target: str
    created_at: str
    base_fingerprint: str
    deltas: list[dict]
    routes: dict[str, dict]
    status: str = "DRAFT"  # VALIDATED · NO_CHANGE · ESCALATED · FAILED
    actions: list[str] = field(default_factory=list)
    files: dict[str, str] = field(default_factory=dict)  # 바꾼 파일 → 새 내용
    attempts: list[dict] = field(default_factory=list)  # 코드 패치 시도마다 모델 답·검사·검증
    validation: dict | None = None  # 마지막 전체 검증
    impact: list[dict] = field(default_factory=list)  # 대표 입력의 판정 전·후
    escalations: list[dict] = field(default_factory=list)
    llm_usage: dict | None = None
    runner_runs: int = 0
    seconds: float = 0.0
    notes: list[str] = field(default_factory=list)
    ground_truth: dict | None = None  # 독립 정답 검사(모델에게 보여 주지 않은 기대 판정)
    # 아래는 BE의 유지보수 기록(PR #13의 MaintenanceRun·ChangeProposalVersion·ValidationAttempt)용
    base_commit: str | None = None  # 대상이 Git에 커밋된 그대로일 때의 기준 커밋
    base_release: str | None = None  # 기준 PolicyRelease(BE가 알려 줄 때)
    proposal_hash: str | None = None  # patch.diff의 SHA-256(write_outputs가 채운다)
    source_checks: list[dict] | None = None  # 출처 점검 내역(source-checks.json)
    snapshots: list[dict] = field(default_factory=list)  # 공식 출처 확인에서 비교한 스냅샷
    validation_attempts: list[dict] = field(default_factory=list)  # 검증 시도: 종류·시각·결과·로그
    # 승인할 수 있는가: 검증을 통과하고(VALIDATED) 독립 정답 평가가 있으면 그것도 통과했을 때만
    approvable: bool = False
    # 아래는 실제 BE 대상 실행(#290)용. 데모 대상 실행에서는 기본값 그대로다
    target_kind: str = "demo"  # backend(실제 BE: 저장소의 정책 원본) · demo(시연용 판단 엔진)
    purpose: str | None = None  # operation(운영 요청) · demo(시연 요청). CLI 실행은 None
    regulation_deltas: list[dict] = field(default_factory=list)  # Delta v2(실제 BE 대상)
    delta_results: list[dict] = field(default_factory=list)  # 항목마다 처리 결과와 까닭
    deleted_files: list[str] = field(default_factory=list)  # 수정안이 지우는 파일
    # 점검 결과 항목의 표준 로직 유형 단위 처리 계획(#462, patcher.logic_plan). 별도 산출물이다
    logic_plans: list[dict] = field(default_factory=list)
    # 엔진 코드를 바꿔야 한다는 요청과 근거의 타당성(patcher.logic_gap). 별도 산출물이다
    code_change_requests: list[dict] = field(default_factory=list)
    logs: dict[str, str] = field(default_factory=dict, repr=False)  # 로그 경로 → 내용(파일로만)
    # 실행 오류의 까닭(샌드박스 없음, 기준 검증 실패). 실행 결과가 아니며 실행 API는 ERROR로 끝낸다
    run_error: str | None = field(default=None, repr=False)

    def as_dict(self) -> dict:
        data = asdict(self)
        data.pop("logs")
        data.pop("run_error")
        data.pop("source_checks")  # 별도 산출물(source-checks.json)이다
        data.pop("logic_plans")  # 별도 산출물(logic-plans.json)이다
        data.pop("code_change_requests")  # 별도 산출물(code-change-requests.json)이다
        return data

    def add_validation_attempt(
        self, kind: str, started_at: str, finished_at: str, ok: bool, payload: dict, **extra
    ) -> None:
        record, path, text = validation_record(
            len(self.validation_attempts) + 1, kind, started_at, finished_at, ok, payload
        )
        self.logs[path] = text
        self.validation_attempts.append({**record, **extra})


def validation_record(
    number: int, kind: str, started_at: str, finished_at: str, ok: bool, payload: dict
) -> tuple[dict, str, str]:
    """검증 기록 하나와 그 로그 파일(수정안 폴더 기준 경로, 내용)."""
    path = f"logs/{number:02d}-{kind.lower()}.json"
    text = json.dumps(payload, ensure_ascii=False, indent=1) + "\n"
    record = {
        "kind": kind,
        "started_at": started_at,
        "finished_at": finished_at,
        "ok": ok,
        "log_path": path,
        "log_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
    }
    return record, path, text
