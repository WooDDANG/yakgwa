"""근거 인용(legal_basis.json)을 원문 파일과 대조한다.

인용은 NFKC 정규화·공백 무시 정확한 부분 문자열로 인용한 파일에 들어 있어야 통과한다. 인용이 줄에
걸쳐도 되고, 인용한 줄 번호가 실제 위치와 5줄 넘게 다르면 통과하되 note를 남긴다.
`file`은 작업 폴더(raw/·normalized/가 있는 폴더) 기준 상대 경로다.
"""

import json
import re
import unicodedata
from pathlib import Path

BASES = Path(__file__).with_name("legal_basis.json")
MIN_QUOTE = 4
LINE_SLACK = 5


def norm(s):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", s or ""))


class _Text:
    """한 파일의 정규화 본문과 줄별 시작 위치(여러 인용이 한 번만 읽도록 캐시한다)."""

    def __init__(self, path):
        lines = Path(path).read_text(encoding="utf-8").splitlines()
        self.offsets = []
        acc = []
        pos = 0
        for ln in lines:
            self.offsets.append(pos)
            n = norm(ln)
            acc.append(n)
            pos += len(n)
        self.whole = "".join(acc)

    def find(self, quote):
        """정규화한 인용이 시작하는 1부터의 줄 번호. 없으면 None."""
        pos = self.whole.find(quote)
        if pos < 0:
            return None
        return max(i for i, o in enumerate(self.offsets) if o <= pos) + 1


def verify_all(bases, root):
    """각 근거에 quote_verified(0/1)·found_line·note를 붙여 돌려준다."""
    root = Path(root)
    cache = {}
    results = []
    for b in bases:
        path = root / (b.get("file") or "")
        q = norm(b.get("quote"))
        if not path.is_file():
            ok, found, note = 0, None, "file not found"
        elif len(q) < MIN_QUOTE:
            ok, found, note = 0, None, "quote too short"
        else:
            if path not in cache:
                cache[path] = _Text(path)
            found = cache[path].find(q)
            if found is None:
                ok, note = 0, "quote not found in file"
            else:
                ls, le = b.get("line_start") or 0, b.get("line_end") or 0
                near = ls - LINE_SLACK <= found <= max(le, ls) + LINE_SLACK
                ok, note = 1, "" if near else f"cited lines {ls}-{le}, found at {found}"
        results.append({**b, "quote_verified": ok, "found_line": found, "note": note})
    return results


def summarize(results):
    return {
        "total": len(results),
        "verified": sum(r["quote_verified"] for r in results),
        "problems": [
            f"{r['basis_id']} ({r['file']}): {r['note'] or 'unverified'}"
            for r in results
            if not r["quote_verified"] or r["note"]
        ],
    }


def run(root, bases_path=BASES):
    bases = json.loads(Path(bases_path).read_text(encoding="utf-8"))
    return summarize(verify_all(bases, root))
