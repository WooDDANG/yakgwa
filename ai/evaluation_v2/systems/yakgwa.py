"""Yakgwa: 점검(보관본 수집·비교·LLM 분류) -> Delta v2 -> admit -> delta_apply를 코드 수정 없이 외부에서 부른다.

진입점은 `patcher.official.collect`(api.worker의 보관본 재생 수집과 같은 호출)로 점검 결과를 만들고
`BackendHarness.propose(check_result=...)`에 넘기는 가장 얇은 길이다. 연구 에이전트(research)는 켜지 않았다.
정책 사본은 임시 Git 저장소에만 쓴다(data/policies는 읽기만).
"""

from __future__ import annotations

import gzip
import shutil
import subprocess
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path

from checker.config import Source
from checker.replay import pages_client
from checker.source_directory import default_directory
from checker.store import SnapshotStore
from evaluation_v2.harness.policy import REPO, build_files
from evaluation_v2.systems.llm_util import snapshot, spent
from patcher import official
from patcher.backend import BackendHarness

AI = REPO / "ai"
PAGE_DIRS = (AI / "evaluation" / "pages", AI / "tests" / "fixtures" / "pages")
SYNTH_SOURCE = "mhlw-personal-import"  # 합성 문서를 실을 출처 ID(BE 출처 목록에 있는 ID)
PREFIX = "data/policies/"


def _git(root: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@example.test", *args],
        cwd=root,
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


def _page(name: str) -> bytes:
    for d in PAGE_DIRS:
        if (d / f"{name}.html.gz").exists():
            return gzip.decompress((d / f"{name}.html.gz").read_bytes())
        if (d / f"{name}.html").exists():
            return (d / f"{name}.html").read_bytes()
    raise FileNotFoundError(name)


def _html(text: str) -> bytes:
    lines = "".join(f"<p>{line}</p>\n" for line in text.split("\n") if line.strip())
    return f"<html><body>{lines}</body></html>".encode()


def _repo(tmp: Path, scenario: dict) -> tuple[Path, str]:
    root = tmp / "repo"
    for rel, body in build_files(scenario["base_policy"]["files"]).items():
        p = root / PREFIX / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(body, encoding="utf-8")
    cap = root / "contracts" / "capabilities"
    cap.mkdir(parents=True)
    shutil.copy(REPO / "contracts" / "capabilities" / "rule-types.json", cap)
    _git(root, "init", "-q")
    _git(root, "add", ".")
    _git(root, "commit", "-q", "-m", "base")
    return root, _git(root, "rev-parse", "HEAD")


def run(scenario: dict, client) -> dict:
    started = time.monotonic()
    before = snapshot(client)
    raw: dict = {}
    with tempfile.TemporaryDirectory() as t, ExitStack() as stack:
        tmp = Path(t)
        try:
            root, commit = _repo(tmp, scenario)
            if scenario["archive"]:
                a = scenario["archive"]
                source = default_directory().resolve(a["source"]).collection
                old_bytes, new_bytes = _page(a["old"]), _page(a["new"])
            else:
                record = default_directory().resolve(SYNTH_SOURCE).collection
                source = Source(
                    id=record.id,
                    country=record.country,
                    url=record.url,
                    kind="html",
                    selectors=("body",),
                )
                old_bytes, new_bytes = _html(scenario["old_doc"]), _html(scenario["new_doc"])
            tmp_old, tmp_new = tmp / "old.html", tmp / "new.html"
            tmp_old.write_bytes(old_bytes)
            tmp_new.write_bytes(new_bytes)
            store = SnapshotStore(tmp / "state")
            old_c = stack.enter_context(pages_client({source.id: tmp_old}, [source]))
            new_c = stack.enter_context(pages_client({source.id: tmp_new}, [source]))
            policy_root = root / "data" / "policies"
            kw = dict(store=store, policy_root=policy_root, emit=lambda s, m: None, delay=0)
            official.collect(
                [source], fetch_client=old_c, llm_client=None, llm_reason="기준 판 심기", **kw
            )
            collected = official.collect(
                [source], fetch_client=new_c, llm_client=client, llm_reason="LLM 없음", **kw
            )
            report = collected.report
            raw["check_result"] = {
                k: report.get(k)
                for k in ("changes", "needs_review", "llm_dismissed", "source_alerts")
            }
            harness = BackendHarness(store, root, log=lambda _: None)
            state, patch = harness.propose(
                f"pilot {scenario['id']}",
                run_id=f"pilot-{scenario['id']}",
                purpose="operation",
                check_result=report,
                base_commit=commit,
            )
            raw.update(
                state_status=state.status,
                regulation_deltas=state.regulation_deltas,
                delta_results=state.delta_results,
                escalations=state.escalations,
                notes=state.notes,
                patch=patch,
            )
            files = {p.removeprefix(PREFIX): c for p, c in state.files.items()}
            files.update({p.removeprefix(PREFIX): None for p in state.deleted_files})
            if state.status in ("UNVALIDATED", "NO_CHANGE") and (
                files or state.status == "NO_CHANGE"
            ):
                status = "updated"
            elif state.status == "ESCALATED":
                status = "escalated"
            else:
                status = "failed"
        except Exception as exc:  # noqa: BLE001 - 실패도 결과에 남긴다
            raw["error"] = f"{type(exc).__name__}: {exc}"[:800]
            status, files = "failed", {}
    return {
        "status": status,
        "files": files,
        **spent(client, before),
        "seconds": round(time.monotonic() - started, 1),
        "raw": raw,
    }
