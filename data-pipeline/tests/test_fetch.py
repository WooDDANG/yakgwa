import hashlib
import io
import json

import fetch
import manifest


class FakeResponse(io.BytesIO):
    def __init__(self, body, url, headers=None):
        super().__init__(body)
        self.headers = headers or {"Content-Type": "text/html", "X-Secret": "drop"}
        self._url = url

    def geturl(self):
        return self._url

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.close()


class FakeOpener:
    def __init__(self, bodies):
        self.bodies = bodies
        self.calls = []

    def open(self, request, timeout=None):
        self.calls.append((request.full_url, request.get_header("Referer")))
        return FakeResponse(self.bodies[request.full_url], request.full_url)


def _fetcher(tmp_path, bodies, **kw):
    return fetch.Fetcher(
        tmp_path / "work",
        tmp_path / "manifest.json",
        opener=FakeOpener(bodies),
        sleep=lambda s: None,
        now=lambda: __import__("datetime").datetime(
            2026, 1, 2, 3, 4, 5, tzinfo=__import__("datetime").timezone.utc
        ),
        **kw,
    )


def test_받은_파일의_해시와_URL과_받은_시각이_manifest에_남는다(tmp_path):
    body = "안내문".encode()
    f = _fetcher(tmp_path, {"https://e.example/a/page.html": body})
    src = {
        "id": "x-src",
        "url": "https://e.example/a/page.html",
        "kind": "html",
        "lang": "ja",
        "publisher": "P",
        "meta": {"k": 1},
    }

    ok, fail = f.run([src], today="2026-12-09", log=lambda m: None)

    assert (ok, fail) == (1, 0)
    [entry] = manifest.load(tmp_path / "manifest.json")["entries"]
    assert entry["sha256"] == hashlib.sha256(body).hexdigest()
    assert entry["url"] == "https://e.example/a/page.html"
    assert entry["fetched_at"] == "2026-01-02T03:04:05+00:00"
    assert entry["path"] == "raw/x-src/2026-12-09/page.html"
    assert entry["http_headers"] == {"Content-Type": "text/html"}  # 허용 목록 밖 헤더는 버린다
    assert entry["meta"] == {"k": 1}
    assert (tmp_path / "work" / entry["path"]).read_bytes() == body


def test_쿠키_워밍업_URL을_먼저_받고_마지막_워밍업을_Referer로_쓴다(tmp_path):
    bodies = {
        "https://e.example/": b"w1",
        "https://e.example/view": b"w2",
        "https://e.example/f.txt": b"x",
    }
    f = _fetcher(tmp_path, bodies)
    src = {
        "id": "s",
        "url": "https://e.example/f.txt",
        "warmup": ["https://e.example/", "https://e.example/view"],
    }

    f.run([src], today="d", log=lambda m: None)

    assert f.opener.calls == [
        ("https://e.example/", None),
        ("https://e.example/view", None),
        ("https://e.example/f.txt", "https://e.example/view"),
    ]


def test_curl_출처는_주입한_받기_함수를_쓰고_해시를_계산한다(tmp_path):
    def run_curl(tmp, url):
        tmp.write_bytes(b"big-file")

    f = _fetcher(tmp_path, {}, run_curl=run_curl)
    src = {
        "id": "chembl",
        "url": "https://e.example/big.sqlite",
        "curl": True,
        "filename": "big.sqlite",
    }

    f.run([src], today="d", log=lambda m: None)

    [entry] = manifest.load(tmp_path / "manifest.json")["entries"]
    assert entry["sha256"] == hashlib.sha256(b"big-file").hexdigest()
    assert entry["bytes"] == 8
    assert not list((tmp_path / "work").rglob("*.part"))


def test_한_출처가_실패해도_나머지를_계속_받는다(tmp_path):
    f = _fetcher(tmp_path, {"https://e.example/ok": b"ok"})  # 두 번째는 KeyError
    logs = []

    ok, fail = f.run(
        [{"id": "a", "url": "https://e.example/bad"}, {"id": "b", "url": "https://e.example/ok"}],
        today="d",
        log=logs.append,
    )

    assert (ok, fail) == (1, 1)
    assert any(line.startswith("FAIL a") for line in logs)


def test_고른_id만_받는다(tmp_path):
    f = _fetcher(tmp_path, {"https://e.example/ok": b"ok"})

    ok, _ = f.run(
        [{"id": "a", "url": "https://e.example/bad"}, {"id": "b", "url": "https://e.example/ok"}],
        wanted={"b"},
        today="d",
        log=lambda m: None,
    )

    assert ok == 1


def test_같은_id와_경로를_다시_받으면_manifest_항목을_바꿔_쓴다(tmp_path):
    f = _fetcher(tmp_path, {"https://e.example/p": b"v1"})
    src = {"id": "a", "url": "https://e.example/p"}
    f.run([src], today="d", log=lambda m: None)
    f.opener.bodies["https://e.example/p"] = b"v2"

    f.run([src], today="d", log=lambda m: None)

    [entry] = manifest.load(tmp_path / "manifest.json")["entries"]
    assert entry["sha256"] == hashlib.sha256(b"v2").hexdigest()


def test_sources_json의_모든_출처가_id와_URL을_갖는다():
    sources = fetch.load_sources()

    assert len(sources) == 126
    assert all(s["id"] and s["url"].startswith("http") for s in sources)


def test_sources_json의_출처는_모두_manifest에_있다():
    manifest_urls = {
        (e["id"], e["url"])
        for e in manifest.load(fetch.pathlib.Path(manifest.__file__).with_name("manifest.json"))[
            "entries"
        ]
    }
    missing = [
        (s["id"], s["url"])
        for s in fetch.load_sources()
        if (s["id"], s["url"]) not in manifest_urls
    ]

    assert missing == [] or all(i.startswith("chembl") for i, _ in missing)


def test_manifest를_다시_계산해_대조한다(tmp_path):
    work = tmp_path / "work"
    (work / "raw" / "a" / "d").mkdir(parents=True)
    (work / "raw" / "a" / "d" / "f.txt").write_bytes(b"hello")
    pages = work / "raw" / "p" / "d"
    pages.mkdir(parents=True)
    (pages / "page-00001.json").write_bytes(b"1")
    (pages / "page-00002.json").write_bytes(b"2")
    entries = [
        {"id": "a", "path": "raw/a/d/f.txt", "sha256": hashlib.sha256(b"hello").hexdigest()},
        {
            "id": "p",
            "path": "raw/p/d",
            "sha256_of": "pages",
            "sha256": hashlib.sha256(b"12").hexdigest(),
        },
        {"id": "bad", "path": "raw/a/d/f.txt", "sha256": "0" * 64},
        {"id": "gone", "path": "raw/none/d/x", "sha256": "0" * 64},
    ]
    (tmp_path / "m.json").write_text(json.dumps({"entries": entries}), encoding="utf-8")

    result = manifest.verify(tmp_path / "m.json", work)

    assert result == {"ok": 2, "missing": ["raw/none/d/x"], "mismatch": ["raw/a/d/f.txt"]}
