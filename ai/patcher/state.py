"""유지보수 실행 상태."""

from __future__ import annotations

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
    status: str = "DRAFT"  # UNVALIDATED · NO_CHANGE · ESCALATED · FAILED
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
    title: str | None = None  # 모델이 쓴 제목(변경 보고서에만 쓴다)
    snapshots: list[dict] = field(default_factory=list)  # 공식 출처 확인에서 비교한 스냅샷
    validation_attempts: list[dict] = field(default_factory=list)  # 검증 시도: 종류·시각·결과·로그
    # 검증을 실행하지 않으므로 항상 False다(contracts의 필드를 유지한다)
    approvable: bool = False
    # 아래는 실제 BE 대상 실행(#290)용. 데모 대상 실행에서는 기본값 그대로다
    target_kind: str = "demo"  # backend(실제 BE: 저장소의 정책 원본) · demo(시연용 판단 엔진)
    purpose: str | None = None  # operation(운영 요청) · demo(시연 요청). CLI 실행은 None
    regulation_deltas: list[dict] = field(default_factory=list)  # Delta v2(실제 BE 대상)
    delta_results: list[dict] = field(default_factory=list)  # 항목마다 처리 결과와 까닭
    deleted_files: list[str] = field(default_factory=list)  # 수정안이 지우는 파일
    # 점검 결과 항목의 표준 로직 유형 단위 처리 계획(#462, patcher.logic_plan). 별도 산출물이다
    logic_plans: list[dict] = field(default_factory=list)
    # 항목·Delta ID → 로직 유형(AI 선택 또는 대응표). 변경 보고서에만 담는다
    logic_types: dict[str, dict] = field(default_factory=dict)
    # 정책 원본의 필드 단위 전·후(core.policy_diff). 변경 보고서에만 담는다
    policy_diff: list[dict] | None = None
    logs: dict[str, str] = field(default_factory=dict, repr=False)  # 로그 경로 → 내용(파일로만)
    # 실행 오류의 까닭(설정 오류 등). 실행 결과가 아니며 실행 API는 ERROR로 끝낸다
    run_error: str | None = field(default=None, repr=False)

    def as_dict(self) -> dict:
        data = asdict(self)
        data.pop("logs")
        data.pop("run_error")
        data.pop("title")  # 변경 보고서(report.json)에 담는다
        data.pop("source_checks")  # 별도 산출물(source-checks.json)이다
        data.pop("logic_plans")  # 별도 산출물(logic-plans.json)이다
        data.pop("logic_types")  # 변경 보고서(report.json)에 담는다
        data.pop("policy_diff")  # 변경 보고서(report.json)에 담는다
        return data
