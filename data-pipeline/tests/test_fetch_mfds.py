import json

import fetch_mfds
import manifest
import pytest

KEY = "TEST-KEY-do-not-persist-0123"


def _page(items, total):
    return json.dumps({"body": {"totalCount": total, "items": items}}).encode()


class FakeApi:
    """총 250건을 100건씩 3쪽으로 준다. fail_first개 호출은 빈 응답으로 실패시킨다."""

    def __init__(self, fail_first=0):
        self.fail_first = fail_first
        self.calls = []

    def __call__(self, endpoint, op, key, page):
        self.calls.append((op, page, key))
        if self.fail_first > 0:
            self.fail_first -= 1
            raise OSError(f"boom {key}")
        n = 100 if page < 3 else 50
        return _page([{"ITEM_SEQ": f"{page}-{i}"} for i in range(n)], 250)


def _run(tmp_path, call, op="getDrugPrdtPrmsnInq08", logs=None):
    return fetch_mfds.run(
        op,
        tmp_path / "work",
        tmp_path / "manifest.json",
        KEY,
        "https://api.example/svc",
        "2026-12-09",
        call=call,
        sleep=lambda s: None,
        log=(logs.append if logs is not None else lambda m: None),
    )


def test_모든_페이지를_받아_행_수와_해시를_manifest에_남긴다(tmp_path):
    entry = _run(tmp_path, FakeApi())

    assert (entry["pages"], entry["rows_saved"], entry["total_count_reported"]) == (3, 250, 250)
    files = sorted((tmp_path / "work" / entry["path"]).glob("page-*.json"))
    assert [f.name for f in files] == ["page-00001.json", "page-00002.json", "page-00003.json"]
    assert manifest.pages_sha256(tmp_path / "work" / entry["path"]) == entry["sha256"]


def test_인증키는_어떤_파일에도_남지_않는다(tmp_path):
    _run(tmp_path, FakeApi())

    for f in tmp_path.rglob("*"):
        if f.is_file():
            assert KEY.encode() not in f.read_bytes(), f


def test_재시도_로그에서도_인증키를_지운다(tmp_path):
    logs = []

    _run(tmp_path, FakeApi(fail_first=2), logs=logs)

    assert any("retry" in line for line in logs)
    assert not any(KEY in line for line in logs)


def test_이미_받은_페이지는_다시_받지_않는다(tmp_path):
    first = FakeApi()
    _run(tmp_path, first)
    second = FakeApi()

    _run(tmp_path, second)

    assert second.calls == []


def test_계속_실패하면_멈춘다(tmp_path):
    with pytest.raises(RuntimeError, match="page 1 failed"):
        _run(tmp_path, FakeApi(fail_first=99))


def test_인증키_환경_변수가_없으면_값을_만들지_않고_멈춘다():
    with pytest.raises(SystemExit):
        fetch_mfds.credentials({})
    with pytest.raises(SystemExit):
        fetch_mfds.credentials({"DATA_GO_KR_SERVICE_KEY": "  "})


def test_엔드포인트는_환경_변수가_없으면_공개_기본값을_쓴다():
    key, endpoint = fetch_mfds.credentials({"DATA_GO_KR_SERVICE_KEY": KEY})
    assert (key, endpoint) == (KEY, fetch_mfds.DEFAULT_ENDPOINT)
    assert (
        fetch_mfds.credentials({"DATA_GO_KR_SERVICE_KEY": KEY, "DATA_GO_KR_ENDPOINT": "https://x"})[
            1
        ]
        == "https://x"
    )


def test_쓰다_멈춘_페이지는_다시_받는다(tmp_path):
    api = FakeApi()
    _run(tmp_path, api)
    broken = next(
        (tmp_path / "work" / "raw" / "mfds-permit-list" / "2026-12-09").glob("page-00002.json")
    )
    broken.write_bytes(b'{"body": {"ite')
    again = FakeApi()

    _run(tmp_path, again)

    assert [c[1] for c in again.calls] == [2]


def test_URL_인코딩된_키도_로그에서_지운다(tmp_path):
    import urllib.parse

    class Leaky(FakeApi):
        def __call__(self, endpoint, op, key, page):
            if not self.calls:
                self.calls.append(1)
                raise OSError("url ?serviceKey=" + urllib.parse.quote_plus(KEY + "+/="))
            return super().__call__(endpoint, op, key, page)

    key = KEY + "+/="
    logs = []
    fetch_mfds.run(
        "getDrugPrdtPrmsnInq08",
        tmp_path / "w",
        tmp_path / "m.json",
        key,
        "https://x",
        "d",
        call=Leaky(),
        sleep=lambda s: None,
        log=logs.append,
    )

    assert not any(urllib.parse.quote_plus(key) in line for line in logs)
