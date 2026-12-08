"""연구 에이전트 도구의 실행 컨텍스트: 도구가 읽을 수 있는 범위와 도구 오류.

기준 커밋·저장소 위치·원문 스냅샷 저장소·웹 allowlist·판정 실행기는 연구 루프가 실행마다
`ResearchContext`로 정하며, 모델이 도구 인자로 바꿀 수 없다.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from functools import cached_property
from pathlib import Path
from typing import Protocol
from urllib.parse import urlsplit

import httpx

from checker.capabilities import CAPABILITIES_REF
from checker.config import Source, SourceRecord, load_catalog
from checker.source_directory import SourceDirectory, default_directory
from checker.store import SnapshotStore, SnapshotVersion
from patcher.runner import repo_snapshot
from patcher.target import REPO
from researcher.web import WebPolicy

REFERENCE_ROOT = REPO / "reference" / "regulation"
SNAPSHOT_ROOT = REPO / "data" / "snapshots"
POLICY_DIR = "data/policies"

MAX_VERSIONS = 20  # 스냅샷을 찾지 못했을 때 알려 주는 버전 수

JURISDICTION = r"^[A-Z]{2}$"
COMMIT = re.compile(r"^[0-9a-f]{40}$")


class ToolError(Exception):
    """도구가 요청을 처리하지 않았다. code는 고정 값, message는 사람이 읽는 이유다."""

    def __init__(self, code: str, message: str, detail: dict | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail or {}


class AssessmentSimulator(Protocol):
    """합성 입력을 실제 판정 엔진으로 판정한다(격리된 실행, 개인정보 없음).

    files는 기준 커밋의 정책 원본 사본({저장소 기준 경로: 내용}), fixtures는 검사를 통과한 합성 입력이다.
    입력마다 {"fixtureId", "verdict", ...} 하나를 같은 순서로 돌려준다. 실행 자체를 하지 못하면
    `patcher.runner.SimulationError`를 던진다(도구는 UNAVAILABLE로 돌려준다).
    """

    def simulate(self, files: dict[str, bytes], fixtures: list[dict]) -> list[dict]: ...


def official_hosts(catalog: dict[str, SourceRecord] | None = None) -> frozenset[str]:
    """기존 공식 출처 host: BE 출처 목록에서 관할이 있는(나라별) 출처의 주소 host(#271 결정 6, ADR-0011).

    관할이 없는 국제 참조 자료(INCB, WCO 등)는 나라의 공식 출처가 아니므로 넣지 않는다.
    """
    records = (catalog if catalog is not None else load_catalog()).values()
    urls = [r.url for r in records if r.jurisdiction is not None]
    return frozenset((urlsplit(url).hostname or "").lower() for url in urls) - {""}


@dataclass
class ResearchContext:
    """도구가 읽을 수 있는 범위. 연구 루프가 실행마다 하나 만들며 모델은 바꾸지 못한다."""

    base_commit: str  # 현행 규정을 읽을 기준 커밋(40자리 SHA)
    repo_root: Path = REPO
    reference_root: Path = REFERENCE_ROOT
    store: SnapshotStore = field(default_factory=lambda: SnapshotStore(SNAPSHOT_ROOT))
    sources: SourceDirectory = field(default_factory=default_directory)  # 출처 directory
    web: WebPolicy | None = None  # 없으면 official_hosts()로 만든다
    http_client: httpx.Client | None = None
    simulator: AssessmentSimulator | None = None

    def __post_init__(self) -> None:
        if not COMMIT.match(self.base_commit):
            raise ValueError(f"기준 커밋은 40자리 커밋 SHA여야 한다: {self.base_commit!r}")
        if self.web is None:
            self.web = WebPolicy.of(official_hosts(self.catalog))

    @property
    def catalog(self) -> dict[str, SourceRecord]:
        """BE 출처 목록."""
        return self.sources.records()

    @property
    def checker_sources(self) -> list[Source]:
        """원문 스냅샷을 모으는 점검기 출처."""
        return self.sources.collected()

    # ---- 기준 커밋(현행 규정) ----

    @cached_property
    def base_files(self) -> dict[str, bytes]:
        """기준 커밋의 정책 원본과 capability 목록. 작업 트리는 보지 않는다."""
        try:
            return repo_snapshot(self.repo_root, self.base_commit, (POLICY_DIR, CAPABILITIES_REF))
        except Exception as exc:  # git 실패(커밋 없음 등)
            raise ToolError(
                "BASE_COMMIT_NOT_FOUND", f"기준 커밋 {self.base_commit}을 읽지 못했다"
            ) from exc

    def base_json(self, path: str) -> dict | None:
        content = self.base_files.get(path)
        return json.loads(content) if content is not None else None

    # ---- 규제 지식(reference/regulation) ----

    def jurisdictions(self) -> list[str]:
        folder = self.reference_root / "jurisdictions"
        return sorted(
            p.name for p in folder.iterdir() if p.is_dir() and re.match(JURISDICTION, p.name)
        )

    def knowledge(self, jurisdiction: str, name: str) -> dict:
        # 나라 코드는 실제 폴더 목록과 맞춰 본 뒤에만 경로로 쓴다(경로 밖으로 나가지 않는다)
        if jurisdiction not in self.jurisdictions():
            raise ToolError(
                "UNKNOWN_JURISDICTION",
                f"규제 지식이 없는 나라다: {jurisdiction}",
                {"known": self.jurisdictions()},
            )
        file = self.reference_root / "jurisdictions" / jurisdiction / f"{name}.json"
        return json.loads(file.read_text(encoding="utf-8"))

    def registry(self) -> dict[str, dict]:
        """나라별 출처 레지스트리의 출처 전체(ID → 항목).

        레지스트리는 BE 출처 ID로 문서의 성격·영역·관계만 적는다. 관할·주소·언어·기관과 근거 등급은
        BE 출처 레코드에서 더한다(ADR-0011). 근거 등급은 원문 스냅샷이 있으면 승인된 근거다.
        """
        found = {}
        for jurisdiction in self.jurisdictions():
            for item in self.knowledge(jurisdiction, "sources")["sources"]:
                record = self.catalog.get(item["id"])
                if record is None:
                    raise ToolError("UNKNOWN_SOURCE", f"BE 출처 목록에 없는 출처다: {item['id']}")
                found[item["id"]] = {
                    **item,
                    "jurisdiction": record.jurisdiction,
                    "url": record.url,
                    "language": record.language,
                    "publisher": record.authority,
                    "basis": "APPROVED_POLICY_SOURCE" if record.approved else "REFERENCE_ONLY",
                }
        return found

    # ---- 원문 스냅샷 ----

    def checker_source(self, source_id: str) -> Source:
        """출처 ID → 원문 스냅샷을 모으는 점검기 출처. 예전 점검기 출처 ID도 지금 ID의 출처가 된다."""
        entry = self.sources.resolve(source_id)
        if entry is not None and entry.collection is not None:
            return entry.collection
        raise ToolError(
            "UNKNOWN_SOURCE",
            f"원문 스냅샷을 모으는 공식 출처가 아니다: {source_id}",
            {"checkerSourceIds": sorted(s.id for s in self.checker_sources)},
        )

    def version(self, source_id: str, raw_sha256: str | None) -> tuple[SnapshotVersion, dict]:
        """원문 스냅샷 한 버전과 그 버전의 정보(해시, 시각, 지금 판인지)."""
        versions = self.store.versions(source_id)
        if not versions:
            raise ToolError("SNAPSHOT_NOT_FOUND", f"{source_id}의 원문 스냅샷이 없다")
        wanted = raw_sha256 or versions[-1]["rawSha256"]
        info = next((v for v in reversed(versions) if v["rawSha256"] == wanted), None)
        found = self.store.find_version(source_id, wanted) if info else None
        if found is None:
            raise ToolError(
                "SNAPSHOT_NOT_FOUND",
                f"{source_id}에 원문 해시 {wanted[:12]}인 스냅샷이 없다",
                {"versions": versions[-MAX_VERSIONS:]},
            )
        return found, info
