"""명령줄: replay가 없는 폴더에도 보고서를 쓰고, 키가 없으면 LLM 단계를 건너뛰며, 저장된 키에
따라 부를 API를 고른다."""

import json
from pathlib import Path

import httpx

import checker.__main__ as cli
from llm.client import BACKUP, NEMOTRON, NEMOTRON_NVIDIA

PAGES = Path(__file__).parent / "fixtures" / "pages"


def test_replay_writes_report_into_a_new_folder(tmp_path, monkeypatch, capsys):
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    monkeypatch.setattr(cli, "REPO_ROOT", tmp_path)  # .env가 없는 곳
    out = tmp_path / "reports" / "changes" / "replay.json"
    code = cli.main(
        [
            "replay",
            "--source",
            "ncd-application",
            str(PAGES / "ncd_en_2025-03-13.html"),
            str(PAGES / "ncd_en_2025-05-11.html"),
            "--state-dir",
            str(tmp_path / "state"),
            "--out",
            str(out),
        ]
    )
    assert code == 0
    report = json.loads(out.read_text(encoding="utf-8"))
    (text,) = report["needs_review"]
    assert text["type"] == "TEXT_CHANGED" and "OPENROUTER_API_KEY" in text["llm_status"]
    assert report["llm_calls"] == 0
    assert not (tmp_path / "state" / "_llm").exists()  # 요청을 하지 않았다
    assert "LLM 건너뜀" in capsys.readouterr().err


def test_nvidia_is_used_first_when_its_key_is_saved(tmp_path, monkeypatch):
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    monkeypatch.setattr(cli, "REPO_ROOT", tmp_path)
    env = tmp_path / ".env"
    page = str(PAGES / "ncd_en_2025-03-13.html")

    def client_for(*options):
        argv = ["replay", "--source", "x", page, page, "--state-dir", str(tmp_path / "s")]
        return cli._llm_client(cli.build_parser().parse_args([*argv, *options]), httpx.Client())

    env.write_text("OPENROUTER_API_KEY=testkey-sk-or-test\n")
    client, _ = client_for()
    assert client.models == (NEMOTRON, BACKUP) and set(client.budgets) == {"openrouter"}
    client, why = client_for("--llm-api", "nvidia")
    assert client is None and "NVIDIA_API_KEY" in why

    env.write_text("OPENROUTER_API_KEY=testkey-sk-or-test\nNVIDIA_API_KEY=testkey-nvapi-test\n")
    client, _ = client_for("--nvidia-daily-limit", "50")
    assert client.models == (NEMOTRON_NVIDIA, BACKUP)
    assert client.budgets["nvidia"].path == tmp_path / "s" / "_llm" / "usage-nvidia.json"
    assert (client.budgets["nvidia"].daily_limit, client.budgets["openrouter"].daily_limit) == (
        50,
        40,
    )
    client, _ = client_for("--llm-api", "openrouter")
    assert client.models == (NEMOTRON, BACKUP)
