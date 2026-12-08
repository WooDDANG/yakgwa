"""sources.json의 출처를 받아 raw/<id>/<날짜>/에 두고 manifest에 URL·sha256·받은 시각을 남긴다.

출처 항목: id, url, lang, publisher, kind, filename?, warmup?(세션 쿠키를 얻으려고 먼저 받는 URL),
curl?(큰 파일은 이어받기 되는 curl), meta?(manifest에 그대로 복사).

네트워크는 `Fetcher`에 주입한다. 시험은 가짜 `opener`와 `run_curl`을 넘겨 호출 없이 돈다.
받은 파일은 신뢰하지 않는 데이터다. 이 모듈은 내려받기만 하고 내용을 해석하지 않는다.
"""

import datetime
import hashlib
import http.cookiejar
import json
import pathlib
import subprocess
import time
import urllib.parse
import urllib.request

import manifest as manifest_io

UA = "Mozilla/5.0 (compatible; research-data-collector/1.0)"
CHUNK = 1 << 20
SOURCES = pathlib.Path(__file__).with_name("sources.json")


def load_sources(path=SOURCES):
    return json.loads(pathlib.Path(path).read_text(encoding="utf-8"))


def default_opener():
    jar = http.cookiejar.CookieJar()
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


def default_run_curl(tmp, url):
    subprocess.run(
        [
            "curl",
            "-4",
            "-fL",
            "--retry",
            "10",
            "--retry-all-errors",
            "-C",
            "-",
            "-A",
            UA,
            "-o",
            str(tmp),
            url,
        ],
        check=True,
    )


class Fetcher:
    def __init__(self, root, manifest_path, opener=None, run_curl=None, sleep=time.sleep, now=None):
        self.root = pathlib.Path(root)
        self.manifest_path = pathlib.Path(manifest_path)
        self.opener = opener or default_opener()
        self.run_curl = run_curl or default_run_curl
        self.sleep = sleep
        self.now = now or (lambda: datetime.datetime.now(datetime.UTC))

    def _get(self, url, referer=None):
        headers = {"User-Agent": UA, "Accept": "*/*"}
        if referer:
            headers["Referer"] = referer
        return self.opener.open(urllib.request.Request(url, headers=headers), timeout=300)

    def fetch(self, src, today):
        url = src["url"]
        warm = src.get("warmup") or []
        warm = [warm] if isinstance(warm, str) else warm
        for w in warm:
            with self._get(w) as r:
                r.read()
        name = (
            src.get("filename")
            or urllib.parse.unquote(pathlib.PurePosixPath(urllib.parse.urlparse(url).path).name)
            or "index.html"
        )
        outdir = self.root / "raw" / src["id"] / today
        outdir.mkdir(parents=True, exist_ok=True)
        out = outdir / name
        tmp = out.with_suffix(out.suffix + ".part")
        h = hashlib.sha256()
        size = 0
        if src.get("curl"):  # 큰 파일: 이어받기 되는 curl(IPv4)
            self.run_curl(tmp, url)
            with open(tmp, "rb") as f:
                while buf := f.read(CHUNK):
                    h.update(buf)
                    size += len(buf)
            tmp.replace(out)
            return self._entry(src, url, url, out, size, h, {})
        with (
            self._get(url, referer=warm[-1] if warm else None) as r,
            open(tmp, "wb") as f,
        ):
            keep = ("content-type", "last-modified", "etag", "content-length")
            headers = {k: v for k, v in r.headers.items() if k.lower() in keep}
            final_url = r.geturl()
            while buf := r.read(CHUNK):
                f.write(buf)
                h.update(buf)
                size += len(buf)
        tmp.replace(out)
        return self._entry(src, url, final_url, out, size, h, headers)

    def _entry(self, src, url, final_url, out, size, h, headers):
        return {
            "id": src["id"],
            "publisher": src.get("publisher"),
            "kind": src.get("kind"),
            "lang": src.get("lang"),
            "url": url,
            "final_url": final_url,
            "path": str(out.relative_to(self.root)),
            "bytes": size,
            "sha256": h.hexdigest(),
            "fetched_at": self.now().isoformat(timespec="seconds"),
            "http_headers": headers,
            **({"meta": src["meta"]} if "meta" in src else {}),
        }

    def run(self, sources, wanted=(), today=None, log=print):
        """출처를 차례로 받는다. 실패해도 계속하고 (ok, fail) 수를 돌려준다."""
        today = today or datetime.date.today().isoformat()
        ok = fail = 0
        for src in sources:
            if wanted and src["id"] not in wanted:
                continue
            try:
                entry = self.fetch(src, today)
                manifest_io.upsert(self.manifest_path, entry)
                ok += 1
                log(f"OK   {src['id']:45s} {entry['bytes']:>12d}  {entry['path']}")
            except Exception as e:  # 끝까지 돌고 마지막에 보고한다
                fail += 1
                log(f"FAIL {src['id']:45s} {src['url']}  -> {e!r}")
            self.sleep(1)
        log(f"done ok={ok} fail={fail}")
        return ok, fail
