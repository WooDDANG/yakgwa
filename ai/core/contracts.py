"""저장소 루트 contracts/의 JSON Schema를 읽어 검증기를 만든다(#279).

- contracts/ 아래의 `*.schema.json`을 하위 폴더까지 모두 읽어 `$id`로 등록한다.
  루트의 유지보수 계약(`urn:yakgwa:contract:patch-request` 등)과 BE Zod에서 생성한
  판정 계약(`assessment/`, `urn:yakgwa:contract:assessment:request` 등)이 한 레지스트리에 있다.
- `$ref`는 같은 스키마 안(`#...`)이거나 등록한 `$id`만 허용한다. 외부 URL 등 그 밖의 참조는
  네트워크로 풀지 않고 읽는 시점에 ContractError로 실패한다.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from functools import cache
from pathlib import Path

from jsonschema import Draft202012Validator
from referencing import Registry, Resource
from referencing.exceptions import NoSuchResource

from core.target import REPO

CONTRACTS = REPO / "contracts"
ID_PREFIX = "urn:yakgwa:contract:"


class ContractError(ValueError):
    """계약 스키마를 등록할 수 없다($id 없음·중복, 로컬에서 풀 수 없는 $ref)."""


def _refs(node) -> Iterator[str]:
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "$ref" and isinstance(value, str):
                yield value
            else:
                yield from _refs(value)
    elif isinstance(node, list):
        for item in node:
            yield from _refs(item)


def _no_retrieval(uri: str):
    # 등록하지 않은 URI는 네트워크·파일에서 가져오지 않는다.
    raise NoSuchResource(ref=uri)


def load_schemas(root: Path = CONTRACTS) -> dict[str, dict]:
    """root 아래(하위 폴더 포함)의 `*.schema.json`을 `$id` → 스키마로 읽는다."""
    schemas: dict[str, dict] = {}
    for path in sorted(root.rglob("*.schema.json")):
        schema = json.loads(path.read_text(encoding="utf-8"))
        schema_id = schema.get("$id")
        if not isinstance(schema_id, str) or not schema_id:
            raise ContractError(f"{path.relative_to(root)}: $id가 없다")
        if schema_id in schemas:
            raise ContractError(f"{path.relative_to(root)}: $id {schema_id}가 겹친다")
        schemas[schema_id] = schema
    for schema_id, schema in schemas.items():
        for ref in _refs(schema):
            base = ref.split("#", 1)[0]
            if base and base not in schemas:
                raise ContractError(f"{schema_id}: 로컬에서 풀 수 없는 $ref {ref}")
    return schemas


def build_registry(schemas: dict[str, dict]) -> Registry:
    return Registry(retrieve=_no_retrieval).with_resources(
        (schema_id, Resource.from_contents(schema)) for schema_id, schema in schemas.items()
    )


@cache
def _default() -> tuple[dict[str, dict], Registry]:
    schemas = load_schemas()
    return schemas, build_registry(schemas)


def contract_validator(name: str) -> Draft202012Validator:
    """계약 하나로 검증하는 검증기. name은 `$id`의 접두사 뒤 부분이다.

    예: `patch-request`(루트), `assessment:request`(하위 폴더). 스키마끼리의 $ref도 푼다.
    형식(`format`)은 BE 시험(Ajv, validateFormats: false)과 같게 검사하지 않는다.
    """
    schemas, registry = _default()
    schema_id = f"{ID_PREFIX}{name}"
    if schema_id not in schemas:
        raise KeyError(f"계약 {schema_id}가 없다")
    return Draft202012Validator(schemas[schema_id], registry=registry)


def format_errors(
    validator: Draft202012Validator,
    data: object,
    *,
    root: str = "(root)",
    limit: int | None = None,
) -> list[str]:
    """JSON Schema 검증 오류를 `경로: 메시지` 목록으로 정리한다."""
    errors = sorted(validator.iter_errors(data), key=lambda e: [str(p) for p in e.absolute_path])
    if limit is not None:
        errors = errors[:limit]
    return [f"{'/'.join(map(str, e.absolute_path)) or root}: {e.message}" for e in errors]
