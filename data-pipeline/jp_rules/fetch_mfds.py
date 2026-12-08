"""식약처 DrugPrdtPrmsnInfoService08 전 페이지를 받아 raw/<id>/<날짜>/page-NNNNN.json으로 둔다.

인증키는 환경 변수 `DATA_GO_KR_SERVICE_KEY`로만 받는다. 어떤 파일(manifest 포함)에도 쓰지 않고, 로그와
예외 메시지에서도 지운다. 엔드포인트는 `DATA_GO_KR_ENDPOINT`로 바꿀 수 있고 없으면 공개 기본값을 쓴다.
이미 받은 페이지는 건너뛰므로 이어서 돌릴 수 있다. 네트워크는 `call`로 주입한다.
"""

import datetime
import hashlib
import json
import os
import pathlib
import time
import urllib.parse
import urllib.request

import manifest as manifest_io

ROWS = 100
DEFAULT_ENDPOINT = "https://apis.data.go.kr/1471000/DrugPrdtPrmsnInfoService08"
KEY_VAR = "DATA_GO_KR_SERVICE_KEY"
ENDPOINT_VAR = "DATA_GO_KR_ENDPOINT"
OPS = {
    "getDrugPrdtPrmsnInq08": "mfds-permit-list",
    "getDrugPrdtPrmsnDtlInq08": "mfds-permit-detail",
    "getDrugPrdtMcpnDtlInq08": "mfds-main-ingredients",
}


def credentials(environ=None):
    """환경 변수에서 (키, 엔드포인트)를 읽는다. 키가 없으면 값을 만들지 않고 멈춘다."""
    environ = os.environ if environ is None else environ
    key = environ.get(KEY_VAR, "").strip()
    if not key:
        raise SystemExit(f"{KEY_VAR} 환경 변수가 필요하다(파일에 쓰지 않는다)")
    return key, environ.get(ENDPOINT_VAR, "").strip() or DEFAULT_ENDPOINT


def http_call(endpoint, op, key, page):
    """한 페이지의 원본 바이트를 돌려준다(실패하면 예외). 시험은 같은 모양의 가짜를 넘긴다."""
    qs = urllib.parse.urlencode(
        {"serviceKey": key, "type": "json", "numOfRows": ROWS, "pageNo": page}
    )
    with urllib.request.urlopen(f"{endpoint}/{op}?{qs}", timeout=120) as r:
        return r.read()


def _fetch_page(call, endpoint, op, key, page, sleep, log, attempts=6):
    for attempt in range(attempts):
        try:
            data = call(endpoint, op, key, page)
            body = json.loads(data)["body"]
            if not body.get("items") and body.get("totalCount") != 0:
                raise ValueError("empty items")  # 게이트웨이가 가끔 items 없는 body를 준다
            return data
        except Exception as e:  # data.go.kr 게이트웨이 오류는 흔하다
            msg = str(e)
            for secret in {key, urllib.parse.quote(key, safe=""), urllib.parse.quote_plus(key)}:
                msg = msg.replace(secret, "***")
            log(f"  retry {op} p{page}: {msg}")
            sleep(3 * (attempt + 1))
    raise RuntimeError(f"{op} page {page} failed")


def _write_atomic(path, data):
    tmp = path.with_suffix(path.suffix + ".part")
    tmp.write_bytes(data)
    tmp.replace(path)


def _page_ok(path):
    """이미 받은 페이지가 온전한지(쓰다 멈춘 파일은 다시 받는다)."""
    try:
        return bool(json.loads(path.read_bytes())["body"].get("items"))
    except (OSError, ValueError, KeyError):
        return False


def run(
    op,
    root,
    manifest_path,
    key,
    endpoint,
    today,
    call=http_call,
    sleep=time.sleep,
    log=print,
    now=None,
):
    sid = OPS[op]
    root = pathlib.Path(root)
    outdir = root / "raw" / sid / today
    outdir.mkdir(parents=True, exist_ok=True)
    first = outdir / "page-00001.json"
    if not _page_ok(first):
        _write_atomic(first, _fetch_page(call, endpoint, op, key, 1, sleep, log))
    total = json.loads(first.read_bytes())["body"]["totalCount"]
    pages = (total + ROWS - 1) // ROWS
    for p in range(2, pages + 1):
        f = outdir / f"page-{p:05d}.json"
        if _page_ok(f):
            continue
        _write_atomic(f, _fetch_page(call, endpoint, op, key, p, sleep, log))
        if p % 50 == 0:
            log(f"  {op} {p}/{pages}")
        sleep(0.2)
    h = hashlib.sha256()
    rows = size = 0
    for f in sorted(outdir.glob("page-*.json")):
        b = f.read_bytes()
        h.update(b)
        size += len(b)
        rows += len(json.loads(b)["body"].get("items") or [])
    now = now or (lambda: datetime.datetime.now(datetime.UTC))
    entry = {
        "id": sid,
        "publisher": "MFDS (data.go.kr)",
        "kind": "api-pages",
        "lang": "ko",
        "url": f"{endpoint}/{op}",  # 키는 넣지 않는다
        "path": str(outdir.relative_to(root)),
        "pages": pages,
        "total_count_reported": total,
        "rows_saved": rows,
        "bytes": size,
        "sha256": h.hexdigest(),
        "sha256_of": "concatenation of page-*.json in name order",
        "fetched_at": now().isoformat(timespec="seconds"),
        "meta": {"license": "이용허락범위 제한 없음", "numOfRows": ROWS},
    }
    manifest_io.upsert(manifest_path, entry)
    log(f"OK {sid}: pages={pages} rows={rows}/{total} bytes={size}")
    return entry
