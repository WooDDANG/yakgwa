"""하네스: 변경을 경로별로 처리하고 수정안을 검증한다(계획서 6.2절).

순서는 코드가 강제한다: 경로 정하기 → 기준 코드 검증 → 데이터 패치 → 코드 패치(모델, 실패하면
구조화된 피드백으로 최대 MAX_ATTEMPTS번) → 전체 검증 → 대표 판정 비교(Shadow Impact Diff)
→ 독립 정답 평가.
대상 코드는 바꾸지 않는다. 승인·반려와 반영은 #8의 BE와 별도 반영 작업이 맡는다(ADR-0005).
"""

from __future__ import annotations

import copy
import hashlib
import json
import time
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path

from checker.rules import VERDICTS
from llm.client import LlmClient, LlmError
from patcher.checks import check_code, handler_path, test_path
from patcher.codegen import ask_for_condition
from patcher.data_patch import apply_data, new_rule
from patcher.delta import Delta, number_or_text
from patcher.route import LIMIT_FIELDS, Route, route_all
from patcher.runner import DockerRunner
from patcher.target import (
    DATA_DIR,
    MANIFEST,
    REGISTRY,
    ConditionSpec,
    Target,
    parse_conditions,
    render_manifest,
    render_registry,
)
from patcher.truth import check_truth, failure_note, passed

MAX_ATTEMPTS = 3  # 계획서: 재시도 2~3회
MAX_CODE_PATCHES = 2  # 한 번에 모델이 쓰는 코드 패치 수(비용 상한)
CASES_FILE = Path(__file__).with_name("impact_cases.json")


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
    logs: dict[str, str] = field(default_factory=dict, repr=False)  # 로그 경로 → 내용(파일로만)
    # 실행 오류의 까닭(샌드박스 없음, 기준 검증 실패). 실행 결과가 아니며 실행 API는 ERROR로 끝낸다
    run_error: str | None = field(default=None, repr=False)

    def as_dict(self) -> dict:
        data = asdict(self)
        data.pop("logs")
        data.pop("run_error")
        return data

    def add_validation_attempt(
        self, kind: str, started_at: str, finished_at: str, ok: bool, payload: dict, **extra
    ) -> None:
        record, path, text = validation_record(
            len(self.validation_attempts) + 1, kind, started_at, finished_at, ok, payload
        )
        self.logs[path] = text
        self.validation_attempts.append({**record, **extra})


def now_utc() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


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


def dump_policy(policy: dict) -> bytes:
    return (json.dumps(policy, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


PROBE_INGREDIENT = "ibuprofen"  # 모든 성분("*")에 적용하는 규칙의 경계를 볼 때 쓰는 일반 성분


def boundary_probes(deltas, routes, policies, travel_date: str) -> list[dict]:
    """기준값을 바꾸는 변경마다 옛 값·새 값과 그 사이 값의 입력을 만든다.

    대표 입력에 경계 근처 입력이 없어도 판정이 엄격해지거나 완화되는 것을 변경 전후 판정 차이에서
    보이게 한다(예: 30일분 상한을 35일분으로 올리면 32일분 입력이 완화된다).
    """
    probes = []
    for d in deltas:
        route = routes[d.id]
        if route.kind != "DATA" or d.op != "UPDATE" or (d.field or "value") != "value":
            continue
        policy = policies.get(d.country.lower()) or {}
        rule = next((r for r in policy.get("rules", []) if r["rule_id"] == route.rule_id), None)
        field_name = LIMIT_FIELDS.get(rule["condition_type"]) if rule else None
        old, new = (rule or {}).get("value"), d.new if d.new is not None else d.value
        numeric = all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in (old, new))
        if field_name is None or not numeric or old == new:
            continue
        low, high = sorted((old, new))
        middle = low + (high - low) // 2 if isinstance(low, int) and isinstance(high, int) else None
        if middle is None or not low < middle < high:
            middle = low + (high - low) / 2
        for value in sorted({low, middle, high}):
            inn = rule["ingredient_inn"] if rule["ingredient_inn"] != "*" else PROBE_INGREDIENT
            amount = {"value": value, "unit": rule["unit"] or "mg"}
            probes.append(
                {
                    "id": f"probe-{d.id}-{value}",
                    "label_ko": f"경계 확인({d.id}): {field_name} {value} (기준 {old} → {new})",
                    "input": {
                        "country": rule["country"],
                        "direction": rule["direction"],
                        "ingredientInn": inn,
                        "travelDate": max(travel_date, d.effective_from or ""),
                        field_name: amount if field_name == "totalAmount" else value,
                    },
                }
            )
    return probes


def compare_impact(before: list[dict], after: list[dict], cases: list[dict]) -> list[dict]:
    labels = {case["id"]: case.get("label_ko", case["id"]) for case in cases}
    after_by_id = {item["id"]: item for item in after}
    rows = []
    for item in before:
        new = after_by_id.get(item["id"], {})
        old_verdict, new_verdict = item.get("verdict"), new.get("verdict")
        looser = (
            old_verdict in VERDICTS
            and new_verdict in VERDICTS
            and VERDICTS.index(new_verdict) > VERDICTS.index(old_verdict)
        )
        rows.append(
            {
                "id": item["id"],
                "label_ko": labels.get(item["id"], item["id"]),
                "before": old_verdict,
                "after": new_verdict,
                "changed": old_verdict != new_verdict,
                "looser": looser,
                "rules_after": [r["rule"] for r in new.get("rules", [])],
            }
        )
    return rows


class Harness:
    def __init__(
        self,
        target: Target,
        runner: DockerRunner,
        client: LlmClient | None = None,
        max_attempts: int = MAX_ATTEMPTS,
        today: str | None = None,
        cases: list[dict] | None = None,
        log: Callable[[str], None] = print,
        on_stage: Callable[[str, str], None] | None = None,
    ) -> None:
        self.target = target
        self.runner = runner
        self.client = client
        self.max_attempts = max_attempts
        self.today = today or datetime.now(UTC).strftime("%Y-%m-%d")
        self.cases = cases if cases is not None else json.loads(CASES_FILE.read_text("utf-8"))
        self.log = log
        # 실행 API의 단계 이벤트(단계 이름, 한국어 메시지)
        self.on_stage = on_stage or (lambda stage, message: None)

    def _policies(self) -> dict[str, dict]:
        folder = self.target.root / DATA_DIR
        return {
            path.stem: json.loads(path.read_text(encoding="utf-8"))
            for path in sorted(folder.glob("*.json"))
        }

    def propose(
        self,
        deltas: list[Delta],
        goal: str,
        run_id: str | None = None,
        truth: dict | None = None,
        base_release: str | None = None,
        *,
        hypothetical: bool,
    ) -> AgentState:
        """수정안을 만들고 검증한다.

        truth가 있으면 검증을 통과한 수정안을 독립 정답으로 한 번 더 검사한다. hypothetical이면
        (만든 규칙으로 된 시험 시나리오) 검증을 통과해도 승인할 수 없다. 부르는 곳마다 이 값을
        빠뜨리지 않고 정하도록 기본값을 두지 않는다.
        """
        started = time.monotonic()
        self.on_stage("ROUTING", f"변경 {len(deltas)}건의 처리 경로를 정한다")
        conditions = self.target.conditions()
        policies = self._policies()
        routes = route_all(deltas, conditions, policies)
        now = datetime.now(UTC)
        state = AgentState(
            run_id=run_id or f"{now:%Y%m%d-%H%M%S}",
            goal=goal,
            target=self.target.display,
            created_at=now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            base_fingerprint=self.target.fingerprint(),
            deltas=[d.as_dict() for d in deltas],
            routes={},
            base_commit=self.target.git_commit(),
            base_release=base_release,
        )
        try:
            work = self._run(deltas, routes, conditions, policies, state)
            if truth is not None and state.status == "VALIDATED":
                self.on_stage("EVALUATING", f"독립 정답 {len(truth['cases'])}건으로 평가한다")
                started_at = now_utc()
                state.ground_truth = check_truth(self.runner, work, truth)
                ok = passed(state.ground_truth)
                state.add_validation_attempt(
                    "GROUND_TRUTH", started_at, now_utc(), ok, state.ground_truth
                )
                if not ok:  # 독립 평가에서 틀리면 수정안 전체가 실패다(승인 대기로 보이면 안 된다)
                    state.status = "FAILED"
                    state.notes.append(failure_note(state.ground_truth))
                self.log(f"독립 정답 검사({truth['source']}): {'통과' if ok else '틀린 판정 있음'}")
        finally:
            state.approvable = state.status == "VALIDATED" and not hypothetical
            if hypothetical and state.status == "VALIDATED":
                state.notes.append(
                    "만든 규칙(가상)으로 된 시험 시나리오의 수정안이라 승인할 수 없다(시연·평가용)"
                )
            state.routes = {d.id: routes[d.id].as_dict() for d in deltas}
            state.escalations = [
                {
                    "delta": d.id,
                    "reason": routes[d.id].reason,
                    "retryable": bool(routes[d.id].retryable),
                }
                for d in deltas
                if routes[d.id].kind == "ESCALATE"
            ]
            if self.client is not None:
                state.llm_usage = self.client.usage.as_dict(self.client.budgets)
            state.runner_runs = self.runner.runs
            state.seconds = round(time.monotonic() - started, 1)
        return state

    def _run(self, deltas, routes, conditions, policies, state: AgentState) -> dict | None:
        """수정안을 만든다. 반영한 대상의 파일들(경로 → 내용)을 돌려준다(수정이 없으면 None)."""
        for d in deltas:
            self.log(f"{d.id} {d.op}: {routes[d.id].kind} — {routes[d.id].reason}")
        if not any(routes[d.id].kind in ("DATA", "CODE") for d in deltas):
            has_escalation = any(routes[d.id].kind == "ESCALATE" for d in deltas)
            state.status = "ESCALATED" if has_escalation else "NO_CHANGE"
            return
        problem = self.runner.problem()
        if problem:  # 실행 오류: 실행 결과(검증 실패)로 적지 않는다
            state.run_error = f"검증할 수 없음: {problem}"
            state.notes.append(state.run_error)
            return
        self.on_stage("BASELINE", "수정 전 판단 엔진을 샌드박스에서 검증한다")
        base = self.target.snapshot()
        # 대표 입력에 더해, 기준값을 바꾸는 변경마다 옛 값·새 값 사이의 입력으로 판정 변화를 본다
        cases = self.cases + boundary_probes(deltas, routes, policies, self.travel_date())
        started_at = now_utc()
        before, _ = self.runner.validate(base, [], cases)
        state.add_validation_attempt(
            "BASELINE",
            started_at,
            now_utc(),
            before.ok,
            {**before.as_dict(), "output": before.output},
        )
        if not before.ok:  # 실행 오류: 수정안과 상관없이 대상 엔진이 이미 실패한다
            state.run_error = "수정 전 판단 엔진의 검증부터 실패했다"
            state.notes.append(f"수정 전 코드의 검증부터 실패했다:\n{before.feedback()}")
            return
        work = dict(base)
        changed: set[str] = set()
        exhausted: list[str] = []  # 코드 수정을 끝까지 시도했지만 검증을 통과하지 못한 변경
        data_deltas = [d for d in deltas if routes[d.id].kind == "DATA"]
        if data_deltas:
            self.on_stage("DATA_PATCH", f"정책 데이터를 고친다({len(data_deltas)}건)")
        for d in deltas:
            if routes[d.id].kind != "DATA":
                continue
            policy = policies[d.country.lower()]
            try:
                action = apply_data(policy, d, routes[d.id], self.today)
            except ValueError as exc:
                routes[d.id] = Route("ESCALATE", f"데이터 패치 실패: {exc}", routes[d.id].rule_id)
                continue
            path = self.target.policy_path(d.country)
            work[path] = dump_policy(policy)
            changed.add(path)
            state.actions.append(f"{d.id} 데이터: {action}")
        code_deltas = [d for d in deltas if routes[d.id].kind == "CODE"]
        for number, d in enumerate(code_deltas):
            if number >= MAX_CODE_PATCHES:
                routes[d.id] = Route(
                    "ESCALATE", f"한 번에 고치는 코드 패치는 {MAX_CODE_PATCHES}건까지"
                )
            elif self.client is None:
                routes[d.id] = Route("ESCALATE", "LLM 없이 실행해 코드 패치를 하지 않음(--no-llm)")
            elif self._code_patch(d, routes, conditions, policies, work, changed, state, cases):
                exhausted.append(d.id)
        if exhausted:
            state.notes.append(
                f"{', '.join(exhausted)}: 정책 코드 수정을 {self.max_attempts}번 시도했지만 "
                "검증을 통과하지 못했다"
            )
        if not changed:
            state.status = "FAILED" if exhausted else "ESCALATED"
            return
        self.on_stage("VALIDATING", "수정안 전체를 샌드박스에서 검증한다")
        started_at = now_utc()
        final, formatted = self.runner.validate(work, sorted(changed), cases)
        state.add_validation_attempt(
            "SANDBOX", started_at, now_utc(), final.ok, {**final.as_dict(), "output": final.output}
        )
        work.update(formatted)
        state.validation = final.as_dict()
        state.files = {path: work[path].decode("utf-8") for path in sorted(changed)}
        state.impact = compare_impact(before.impact or [], final.impact or [], cases)
        state.status = "VALIDATED" if final.ok and not exhausted else "FAILED"
        if not final.ok:
            state.notes.append(f"전체 검증 실패:\n{final.feedback()}")
        return work

    def travel_date(self) -> str:
        """경계 확인 입력의 여행일(대표 입력과 같은 날)."""
        return max(case["input"]["travelDate"] for case in self.cases) if self.cases else self.today

    def _code_patch(
        self, d: Delta, routes, conditions, policies, work, changed, state, cases
    ) -> bool:
        """새 조건의 처리기를 모델에게 쓰게 한다. 시도를 다 쓰고도 검증에 실패하면 True."""
        feedback = previous = None
        why = routes[d.id].reason  # 경로를 정한 까닭(엔진이 왜 표현하지 못하는지)을 모델에게 준다
        for number in range(1, self.max_attempts + 1):
            started = time.monotonic()
            attempt: dict = {"delta": d.id, "attempt": number}
            state.attempts.append(attempt)
            self.log(f"{d.id} 코드 패치 시도 {number}/{self.max_attempts}: 모델에게 묻는 중")
            self.on_stage("CODE_PATCH", f"{d.id} 정책 코드 수정 시도 {number}/{self.max_attempts}")
            try:
                answer = ask_for_condition(
                    self.client, self.target, d, conditions, feedback, previous, why
                )
            except LlmError as exc:
                attempt["error"] = str(exc)
                routes[d.id] = Route(
                    "ESCALATE", f"코드 패치용 LLM 호출 실패: {exc}", retryable=True
                )
                return False
            data = answer.data
            attempt.update(
                decision=data.get("decision"),
                condition_type=data.get("condition_type"),
                reason_ko=data.get("reason_ko"),
                served_by=answer.served_by,
                prompt_tokens=answer.prompt_tokens,
                completion_tokens=answer.completion_tokens,
                cached=answer.cached,
            )
            if data.get("decision") == "ESCALATE":
                reason = data.get("reason_ko", "")
                routes[d.id] = Route("ESCALATE", f"모델이 사람 확인 필요로 넘김: {reason}")
                attempt["seconds"] = round(time.monotonic() - started, 1)
                return False
            errors = check_code(data, conditions)
            if errors:
                attempt["static_errors"] = errors
                attempt["seconds"] = round(time.monotonic() - started, 1)
                self.log(f"  정적 검사 실패 {len(errors)}건")
                feedback = "\n".join(f"- {error}" for error in errors)
                previous = data
                continue
            candidate, paths, policy, action = self._with_condition(
                d, data, conditions, policies, work
            )
            started_at = now_utc()
            result, formatted = self.runner.validate(candidate, sorted(changed | paths), cases)
            state.add_validation_attempt(
                "CODE_PATCH",
                started_at,
                now_utc(),
                result.ok,
                {**result.as_dict(), "output": result.output},
                delta=d.id,
                attempt=number,
            )
            attempt["validation"] = {
                "ok": result.ok,
                "typecheck_ok": result.typecheck_ok,
                "tests_total": result.tests_total,
                "tests_failed": result.tests_failed,
                "feedback": result.feedback(),
            }
            attempt["seconds"] = round(time.monotonic() - started, 1)
            if result.ok:
                work.clear()
                work.update(candidate)
                work.update(formatted)
                changed |= paths
                name = data["condition_type"]
                conditions[name] = ConditionSpec(
                    name.lower(), data["value_kind"], tuple(data["units"])
                )
                policies[d.country.lower()] = policy
                routes[d.id] = Route("CODE", f"새 조건 {name}: {data.get('reason_ko', '')}")
                state.actions.append(f"{d.id} 코드: {action}")
                self.log(f"  검증 통과(시험 {result.tests_total}개)")
                return False
            errors = len(result.typecheck_errors)
            self.log(f"  검증 실패: 시험 실패 {result.tests_failed}개, 타입 오류 {errors}개")
            feedback = result.feedback()
            previous = data
        routes[d.id] = Route(
            "ESCALATE", f"코드 패치를 {self.max_attempts}번 시도했지만 검증을 통과하지 못함"
        )
        return True

    def _with_condition(self, d: Delta, data: dict, conditions, policies, work):
        """모델의 처리기·시험에 조건 목록·registry·규칙 행을 더한 후보 파일들."""
        name = data["condition_type"]
        module = name.lower()
        spec = ConditionSpec(module, data["value_kind"], tuple(data["units"]))
        manifest = json.loads(work[MANIFEST])
        merged = {**parse_conditions(manifest), name: spec}
        candidate = dict(work)
        candidate[MANIFEST] = render_manifest(manifest, merged).encode("utf-8")
        candidate[REGISTRY] = render_registry(merged).encode("utf-8")
        candidate[handler_path(module)] = data["handler_ts"].encode("utf-8")
        candidate[test_path(module)] = data["test_ts"].encode("utf-8")
        policy = copy.deepcopy(policies[d.country.lower()])
        value = None
        if spec.value == "number":
            value = number_or_text(data.get("rule_value"))
        elif spec.value == "text":
            value = data.get("rule_value") or None
        unit = (data.get("rule_unit") or None) if spec.value == "number" else ""
        rule = new_rule(d, self.today, name, value=value, unit=unit)
        if spec.value == "none":
            rule["value"] = None
        policy["rules"].append(rule)
        policy_path = self.target.policy_path(d.country)
        candidate[policy_path] = dump_policy(policy)
        paths = {MANIFEST, REGISTRY, handler_path(module), test_path(module), policy_path}
        action = f"조건 {name} 추가(처리기·시험·조건 목록), 규칙 {rule['rule_id']} 추가"
        return candidate, paths, policy, action
