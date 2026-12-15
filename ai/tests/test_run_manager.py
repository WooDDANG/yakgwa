"""RunManager의 산출물 접근 규칙(#62). FastAPI 없이 RunManager interface만으로 확인한다."""

import pytest

from api.runs import (
    ArtifactMissing,
    NoProposal,
    RunErrored,
    RunManager,
    RunNotFinished,
    UnknownRun,
    write_json,
    write_result,
)


class Alive:
    def poll(self):
        return None

    def kill(self):
        pass

    def stop(self, grace_s):
        pass


@pytest.fixture
def manager(tmp_path):
    return RunManager(
        tmp_path / "runs",
        launch=lambda folder: Alive(),
        stop_worker=lambda folder: True,
    )


S1 = {"input": {"kind": "scenario", "scenario_id": "S1"}}


def started(manager, run_id="run-a"):
    manager.start({**S1, "run_id": run_id})
    return manager.folder(run_id)


def finish(manager, folder, result, files=("report.json", "proposal.json", "patch.diff")):
    """실행 프로세스가 끝났다고 치고 결과와 산출물 파일을 둔다(진행 중 표시를 지운다)."""
    write_result(folder, "DONE", result=result, approvable=False)
    out = manager.output_folder(folder.name)
    out.mkdir(exist_ok=True)
    for name in files:
        (out / name).write_text(f"{name} 내용", encoding="utf-8")
    manager._running.clear()


def test_없는_실행은_UnknownRun(manager):
    with pytest.raises(UnknownRun):
        manager.artifact("run-none", "report.json")
    with pytest.raises(UnknownRun):
        manager.artifact("../etc", "report.json")


def test_대기와_진행_중에는_RunNotFinished(manager):
    folder = started(manager)
    with pytest.raises(RunNotFinished, match="QUEUED"):
        manager.artifact("run-a", "report.json")
    (folder / "events.jsonl").write_text(
        '{"at": "2026-01-01T00:00:00Z", "stage": "ROUTING", "message_ko": "x"}\n'
    )
    with pytest.raises(RunNotFinished, match="RUNNING"):
        manager.artifact("run-a", "proposal.json")


def test_실행_오류로_끝나면_RunErrored(manager):
    folder = started(manager)
    write_result(folder, "ERROR", error="깨졌다")
    manager._running.clear()
    for name in ("report.json", "proposal.json", "patch.diff"):
        with pytest.raises(RunErrored):
            manager.artifact("run-a", name)


@pytest.mark.parametrize("result", ["NO_CHANGE", "ESCALATED"])
def test_수정안이_없는_결과는_보고서만_준다(manager, result):
    folder = started(manager)
    finish(manager, folder, result, files=("report.json",))
    report = manager.artifact("run-a", "report.json")
    assert report.read_text(encoding="utf-8") == "report.json 내용"
    for name in ("proposal.json", "patch.diff"):
        with pytest.raises(NoProposal) as caught:
            manager.artifact("run-a", name)
        assert caught.value.result == result
    assert "수정안이 없는 실행 결과다" in str(caught.value)


@pytest.mark.parametrize("result", ["UNVALIDATED", "VALIDATED", "FAILED"])
def test_수정안이_있는_결과는_모든_산출물을_준다(manager, result):
    folder = started(manager)
    finish(manager, folder, result)
    for name in ("report.json", "proposal.json", "patch.diff"):
        assert manager.artifact("run-a", name).is_file()


def test_끝났는데_파일이_없으면_ArtifactMissing(manager):
    folder = started(manager)
    finish(manager, folder, "UNVALIDATED", files=("report.json",))
    with pytest.raises(ArtifactMissing, match="patch.diff"):
        manager.artifact("run-a", "patch.diff")


def test_산출물_폴더_자체가_없어도_ArtifactMissing(manager):
    folder = started(manager)
    write_json(
        folder / "result.json", {"status": "DONE", "finished_at": None, "result": "NO_CHANGE"}
    )
    manager._running.clear()
    with pytest.raises(ArtifactMissing, match="report.json"):
        manager.artifact("run-a", "report.json")
