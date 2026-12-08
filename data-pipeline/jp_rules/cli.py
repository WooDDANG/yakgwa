"""일본 판정 데이터 파이프라인 진입점.

    python -I data-pipeline/jp_rules/cli.py <명령> [옵션]

`-I`(격리 모드)는 스크립트 폴더와 현재 폴더를 import 경로에 넣지 않는다. 받은 파일 옆에 놓인 `json.py`
같은 파일이 import되지 않게 하려는 것이라, 이 진입점이 스크립트 폴더만 직접 경로에 넣는다.
작업 폴더(원본 `raw/`와 결과 `normalized/`)는 스크립트 폴더와 분리하며, 스크립트 폴더 안이면 거부한다.

작업 폴더: --root, 없으면 환경 변수 YAKGWA_JP_WORKDIR, 없으면 data-pipeline/work/jp(gitignore).
식약처 인증키는 환경 변수 DATA_GO_KR_SERVICE_KEY로만 받는다.
"""

import argparse
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))  # -I는 스크립트 폴더를 넣지 않는다

DEFAULT_ROOT = HERE.parent / "work" / "jp"
MANIFEST = HERE / "manifest.json"


def resolve_root(arg):
    root = Path(arg or os.environ.get("YAKGWA_JP_WORKDIR") or DEFAULT_ROOT).resolve()
    if root == HERE or HERE in root.parents:
        raise SystemExit("작업 폴더는 스크립트 폴더와 분리해야 한다: " + str(root))
    return root


def build_parser():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    p.add_argument("--root", help="작업 폴더(raw/·normalized/가 생기는 곳)")
    p.add_argument("--manifest", default=str(MANIFEST), help="해시 manifest 경로")
    sub = p.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch", help="sources.json 출처를 받는다(네트워크)")
    f.add_argument("ids", nargs="*", help="받을 source id(없으면 전부)")
    m = sub.add_parser("fetch-mfds", help="식약처 API 전 페이지를 받는다(키는 환경 변수, 네트워크)")
    m.add_argument("ops", nargs="*", help="오퍼레이션 이름(없으면 전부)")
    sub.add_parser("law-to-text", help="e-Gov 법령 XML -> normalized/laws/*.md")
    sub.add_parser("doc-to-text", help="HTML·PDF -> normalized/docs/*.txt")
    sub.add_parser("normalize-jp-lists", help="일본 목록 -> normalized/jp_*.csv")
    n = sub.add_parser("normalize-mfds", help="식약처 원본 -> normalized/mfds_*.csv")
    n.add_argument("--date", help="raw/mfds-*/ 아래 날짜 폴더(없으면 가장 최근)")
    v = sub.add_parser("verify-citations", help="근거 인용을 원문과 대조한다")
    v.add_argument("--bases", help="근거 JSON(기본: legal_basis.json)")
    e = sub.add_parser(
        "export-reference", help="규칙 DB의 일본 참조 데이터 -> data/policies/jp-reference/*.json"
    )
    e.add_argument("--db", required=True, help="규칙 DB(sqlite, 읽기 전용으로만 연다)")
    e.add_argument("--out", help="내보낼 폴더(기본: data/policies/jp-reference)")
    e.add_argument(
        "--check", action="store_true", help="쓰지 않고 저장소의 JSON이 DB와 같은지만 본다"
    )
    sub.add_parser("verify-manifest", help="받은 원본의 sha256을 다시 계산해 manifest와 대조한다")
    c = sub.add_parser("consistency", help="규칙 DB에 일관성 검사를 돌린다")
    c.add_argument("--db", required=True, help="규칙 DB(sqlite, 읽기 전용으로만 연다)")
    c.add_argument("--out", help="결과 JSON 경로")
    return p


def main(argv=None):
    args = build_parser().parse_args(argv)
    root = resolve_root(args.root)
    if args.cmd == "fetch":
        import fetch

        ok, fail = fetch.Fetcher(root, args.manifest).run(fetch.load_sources(), set(args.ids))
        return 1 if fail else 0
    if args.cmd == "fetch-mfds":
        import datetime

        import fetch_mfds

        key, endpoint = fetch_mfds.credentials()
        today = datetime.date.today().isoformat()
        for op in args.ops or fetch_mfds.OPS:
            fetch_mfds.run(op, root, args.manifest, key, endpoint, today)
        return 0
    if args.cmd == "law-to-text":
        import law_to_text

        for sid, n in law_to_text.run(root).items():
            print(sid, n)
        return 0
    if args.cmd == "doc-to-text":
        import doc_to_text

        for name, n in doc_to_text.run(root).items():
            print(f"{n:>8} {name}")
        return 0
    if args.cmd == "normalize-jp-lists":
        import normalize_jp_lists

        print(normalize_jp_lists.run(root))
        return 0
    if args.cmd == "normalize-mfds":
        import normalize_mfds

        print(normalize_mfds.main(root, args.date))
        return 0
    if args.cmd == "verify-citations":
        import verify_citations

        r = verify_citations.run(root, args.bases or verify_citations.BASES)
        print(f"인용 검증 통과: {r['verified']}/{r['total']}")
        for line in r["problems"]:
            print("  -", line)
        return 0 if r["verified"] == r["total"] else 1
    if args.cmd == "export-reference":
        import export_reference

        out = Path(args.out) if args.out else export_reference.DEFAULT_OUT
        if args.check:
            stale = export_reference.check(Path(args.db), out)
            print(
                "저장소의 정책 JSON이 DB와 같다"
                if not stale
                else "DB와 다른 파일: " + ", ".join(stale)
            )
            return 1 if stale else 0
        for table, count in export_reference.export(Path(args.db), out).items():
            print(f"{count:>6} {table}")
        return 0
    if args.cmd == "verify-manifest":
        import manifest

        r = manifest.verify(args.manifest, root)
        print(f"일치 {r['ok']}, 없음 {len(r['missing'])}, 불일치 {len(r['mismatch'])}")
        for path in r["mismatch"]:
            print("  불일치:", path)
        return 1 if r["mismatch"] else 0
    if args.cmd == "consistency":
        import consistency_check

        result = consistency_check.run(args.db, args.out)
        print(consistency_check.summary(result))
        return 0
    return 2


if __name__ == "__main__":
    sys.exit(main())
