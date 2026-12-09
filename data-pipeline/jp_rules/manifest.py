"""원본 해시 manifest(URL·sha256·받은 시각)를 읽고 쓰고 다시 계산해 대조한다.

manifest의 `path`는 작업 폴더(raw/·normalized/가 있는 폴더) 기준 상대 경로다. 파일 항목은 그 파일의
sha256이고, `sha256_of`가 적힌 항목(API 쪽 묶음)은 폴더 안 `page-*.json`을 이름 순서로 이은 바이트의
sha256이다.
"""

import hashlib
import json
import os
from pathlib import Path

CHUNK = 1 << 20


def load(path):
    path = Path(path)
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return {"entries": []}


def upsert(path, entry):
    """같은 id·path 항목을 바꿔 쓴다. 매번 다시 읽고 임시 파일로 바꿔 쓴다(파일 잠금은 없으니 같은 manifest에 동시에 쓰는 실행은 피한다)."""
    manifest = load(path)
    manifest["entries"] = [
        e
        for e in manifest["entries"]
        if not (e["id"] == entry["id"] and e["path"] == entry["path"])
    ]
    manifest["entries"].append(entry)
    # 쓰다 멈춰도 manifest가 잘리지 않도록 임시 파일에 쓰고 바꿔 놓는다.
    tmp = Path(str(path) + ".tmp")
    tmp.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def file_sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while buf := f.read(CHUNK):
            h.update(buf)
    return h.hexdigest()


def pages_sha256(directory):
    """폴더 안 page-*.json을 이름 순서로 이은 바이트의 sha256."""
    h = hashlib.sha256()
    for f in sorted(Path(directory).glob("page-*.json")):
        h.update(f.read_bytes())
    return h.hexdigest()


def verify(manifest_path, root):
    """manifest의 모든 항목을 다시 계산해 대조한다.

    {"ok": 일치 수, "missing": [경로], "mismatch": [경로]}를 돌려준다. 받지 않은 원본은 missing이다.
    """
    root = Path(root)
    result = {"ok": 0, "missing": [], "mismatch": []}
    for e in load(manifest_path)["entries"]:
        p = root / e["path"]
        if p.is_dir():
            actual = pages_sha256(p) if e.get("sha256_of") else None
        elif p.is_file():
            actual = file_sha256(p)
        else:
            result["missing"].append(e["path"])
            continue
        if actual is None:
            result["missing"].append(e["path"])
        elif actual == e["sha256"]:
            result["ok"] += 1
        else:
            result["mismatch"].append(e["path"])
    return result
