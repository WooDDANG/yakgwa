"""분류(triage) 프롬프트 생성과 분할 호출(ask_in_halves)."""

from __future__ import annotations

import json
from collections.abc import Callable

from checker.capabilities import CAPABILITIES, NOT_IN_ENGINE, Capabilities
from checker.config import Source
from checker.triage_models import (
    CONDITION_HINTS,
    COUNTRY_NAMES,
    MAX_PROMPT_CHARS,
    MAX_PROMPT_RULES,
    MAX_SPLITS,
    NOT_IN_ENGINE_HINT,
    Item,
    Piece,
    PromptTooLong,
)
from llm.client import BudgetExhausted, LlmAnswer, LlmCutOff, LlmError
from llm.prompts import load_prompt


def condition_lines(capabilities: Capabilities | None = None) -> str:
    """분류 프롬프트의 condition_type 목록. 판정 엔진의 capability 목록에서 만든다."""
    lines = []
    for capability in capabilities.items if capabilities is not None else CAPABILITIES:
        hint = CONDITION_HINTS.get(capability.rule_type)
        lines.append(
            f"- {capability.rule_type}: {capability.description}" + (f" ({hint})" if hint else "")
        )
        if capabilities is not None:
            contract = {
                "targets": capability.accepted_targets,
                "parameters": capability.parameters,
                "inputs": capability.possible_inputs,
            }
            lines.append(json.dumps(contract, ensure_ascii=False, separators=(",", ":")))
    lines.append(f"- {NOT_IN_ENGINE}: {NOT_IN_ENGINE_HINT}")
    return "\n".join(lines)


# 조건 유형 목록은 판정 엔진의 capability 목록에서 만들어 한 번만 채운다.
_CONDITIONS = condition_lines()


def system_prompt(
    country: str,
    capabilities: Capabilities | None = None,
    logic_types: list[dict] | None = None,
) -> str:
    """분류 프롬프트(`prompts/triage_system.txt`)에 나라 이름과 조건 유형 목록을 채운다."""
    conditions = _CONDITIONS if capabilities is None else condition_lines(capabilities)
    prompt = load_prompt("triage_system", country=country, conditions=conditions)
    if logic_types:
        types = "\n".join(
            f"- {row['canonical_id']} | {row['name_ko']} | {row['description_ko']}"
            for row in logic_types
        )
        prompt += load_prompt("triage_logic_types", types=types)
    return prompt


def build_messages(
    source: Source,
    url: str,
    items: list[Item],
    rules: list[dict],
    capabilities: Capabilities | None = None,
    logic_types: list[dict] | None = None,
) -> list[dict]:
    lines = [f"Page: {source.id} ({url})", f"Country: {source.country}", ""]
    lines.append("Existing rules relevant to this page:")
    if rules:
        for rule in rules[:MAX_PROMPT_RULES]:
            value = (
                f" {rule.get('value')} {rule.get('unit')}" if rule.get("value") is not None else ""
            )
            lines.append(
                f"- {rule['rule_id']}: {rule['condition_type']} {rule['ingredient_inn']}{value}"
            )
            if "regulation_id" in rule:
                policy = rule.get("policy_record") or {}
                scope = policy.get("target", rule.get("applies_to"))
                parameters = policy.get("parameters")
                evidence = rule.get("source_ids")
                policy_evidence = policy.get("evidence")
                if isinstance(policy_evidence, list):
                    # 인용문·번역·위치는 길어 프롬프트 한도를 넘기므로 근거 출처 ID만 보인다(#461)
                    source_ids = dict.fromkeys(
                        source_id
                        for item in policy_evidence
                        if isinstance(item, dict)
                        and isinstance(source_id := item.get("sourceId"), str)
                        and source_id.strip()
                    )
                    evidence = list(source_ids) or evidence
                lines.append(
                    f"  scope={scope} parameters={parameters} "
                    f"effective={rule.get('effective_from')}..{rule.get('effective_until')} "
                    f"verdict={rule.get('verdict_if_triggered')} evidence={evidence}"
                )
        if len(rules) > MAX_PROMPT_RULES:
            lines.append("- Additional existing rules were omitted.")
    else:
        lines.append("- none")
    for item in items:
        lines += [
            "",
            f"Change {item.number}" + (" (a table note)" if item.origin == "note" else ""),
        ]
        if item.list_title:
            lines.append(f"  List: {item.list_title}")
        lines += [f"  {line}" for line in item.context_before]
        lines += [f"- {line}" for line in item.removed]
        lines += [f"+ {line}" for line in item.added]
        lines += [f"  {line}" for line in item.context_after]
    country = COUNTRY_NAMES.get(source.country, source.country)
    return [
        {"role": "system", "content": system_prompt(country, capabilities, logic_types)},
        {"role": "user", "content": "\n".join(lines)},
    ]


def prompt_too_long(
    source: Source,
    url: str,
    rules: list[dict],
    items: list[Item],
    *,
    capabilities: Capabilities | None = None,
    max_chars: int = MAX_PROMPT_CHARS,
    logic_types: list[dict] | None = None,
) -> bool:
    messages = build_messages(source, url, items, rules, capabilities, logic_types)
    return sum(len(m["content"]) for m in messages) > max_chars


def ask_in_halves(
    items: list[Item],
    ask: Callable[[list[Item], str], LlmAnswer],
    too_long: Callable[[list[Item]], bool] | None = None,
    max_splits: int = MAX_SPLITS,
    ask_short: Callable[[list[Item], str], LlmAnswer] | None = None,
) -> list[Piece]:
    """묶음을 한 번에 부르고, 너무 크면 반으로 나눠 다시 부른다.

    너무 크다는 것은 답이 잘렸거나(LlmCutOff) 보내기 전에 too_long이 참인 것이다. 나누기는
    max_splits번까지 하고, 그래도 크면 그 묶음을 error와 함께 돌려준다. 다만 답이 잘린 묶음은
    돌려주기 전에 ask_short(답이 짧아지는 질문)로 한 번 더 묻는다. 다른 실패는 나눠도
    나아지지 않으므로 나누지 않는다. 하루 한도를 다 쓰면(BudgetExhausted) 남은 묶음은 부르지
    않는다. ask(묶음, 나눈 자리)는 답을 돌려주거나 LlmError를 던진다. 돌려주는 묶음들은 items를
    순서대로 빠짐없이 나눈다.
    """
    pieces: list[Piece] = []
    stopped: BudgetExhausted | None = None

    def visit(batch: list[Item], label: str) -> None:
        nonlocal stopped
        error: LlmError | None = stopped
        if error is None and too_long is not None and too_long(batch):
            error = PromptTooLong("바뀐 곳이 너무 길어 모델을 부르지 않음(사람이 확인)")
        if error is None:
            try:
                pieces.append(Piece(batch, label, answer=ask(batch, label)))
                return
            except BudgetExhausted as exc:
                error = stopped = exc
            except LlmError as exc:
                error = exc
        too_big = isinstance(error, (LlmCutOff, PromptTooLong))
        if too_big and len(batch) > 1 and len(label) < max_splits:
            middle = (len(batch) + 1) // 2
            visit(batch[:middle], label + "a")
            visit(batch[middle:], label + "b")
            return
        if isinstance(error, LlmCutOff) and ask_short is not None:
            try:
                pieces.append(Piece(batch, label, answer=ask_short(batch, label)))
                return
            except BudgetExhausted as exc:
                error = stopped = exc
            except LlmError as exc:
                error = exc
        pieces.append(Piece(batch, label, error=error))

    visit(list(items), "")
    return pieces
