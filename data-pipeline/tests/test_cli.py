import subprocess
import sys
from pathlib import Path

import cli
import pytest

CLI = Path(cli.__file__)


def test_작업_폴더가_스크립트_폴더_안이면_거부한다():
    with pytest.raises(SystemExit):
        cli.resolve_root(str(CLI.parent / "work"))


def test_작업_폴더를_고르는_순서는_인자_환경_변수_기본값이다(monkeypatch, tmp_path):
    monkeypatch.setenv("YAKGWA_JP_WORKDIR", str(tmp_path / "env"))
    assert cli.resolve_root(str(tmp_path / "arg")) == (tmp_path / "arg").resolve()
    assert cli.resolve_root(None) == (tmp_path / "env").resolve()
    monkeypatch.delenv("YAKGWA_JP_WORKDIR")
    assert cli.resolve_root(None) == cli.DEFAULT_ROOT.resolve()


def test_격리_모드_python으로_진입점이_돈다(tmp_path):
    result = subprocess.run(
        [sys.executable, "-I", str(CLI), "--root", str(tmp_path), "verify-manifest"],
        capture_output=True,
        text=True,
        cwd=tmp_path,
    )

    assert result.returncode == 0, result.stderr
    assert "없음 128" in result.stdout  # 아직 받지 않았다


def test_받은_파일_옆의_모듈은_import되지_않는다(tmp_path):
    (tmp_path / "json.py").write_text("raise SystemExit('planted')\n")

    result = subprocess.run(
        [sys.executable, "-I", str(CLI), "--root", str(tmp_path / "w"), "verify-manifest"],
        capture_output=True,
        text=True,
        cwd=tmp_path,
    )

    assert "planted" not in result.stdout + result.stderr
