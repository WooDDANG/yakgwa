"""규칙 DB의 초안 규칙에 기계적 일관성 검사를 돌려 결과를 낸다.

검사: 결과값 어휘, 낡은 참조, 결정(D1~D8)과의 모순, 분야 간 중복(같은 표준 유형과 같은 대상 계열).
해석이 갈리는 판단은 사람 검토자에게 남긴다. DB는 읽기 전용으로만 연다.
"""

import json
import re
import sqlite3
from collections import Counter
from pathlib import Path

FAMILIES = {
    "1개월분(처방·독극)": r"rx-poison-1month|pmd-rx-1month",
    "2개월분(기타)": r"other-2month",
    "외용제 24개": r"external-24",
    "의약부외품": r"quasi-drug",
    "향정 1개월/輸入確認": r"psychotropic-one-month|psychotropic-crossref|psychotropics-carry|psychotropic-injectable-import",
    "향정 주사제": r"psychotropic-injectable",
    "본인 휴대·우편/대리": r"mail-or-proxy|self-carry-only|personal-carry-only",
    "본인 사용 목적": r"personal-use-only|not-own-treatment",
    "뇌기능 성분": r"brain",
    "건강피해 우려": r"serious-h",
    "지정약물": r"designated-substance",
    "마약 허가": r"narcotics-defer|medical-narcotic-carry-permit",
    "각성제 원료 허가": r"stimulant-raw-materials-permit|srm-carry-import-permit|srm-no-concentration",
    "각성제 금지": r"stimulants-prohibited|amphetamine-methamphetamine-ban",
    "THC 잔류": r"thc-residu|delta9-thc-residue",
    "CBN": r"cbn",
}
PROXY_WORDS = ("proxy", "대리", "우편", "타인", "판매")


def open_readonly(path):
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    return con


def check(con):
    vocab = {
        r[0]
        for r in con.execute("SELECT verdict FROM verdict_vocabulary")
        if not r[0].startswith("_")
    }
    rules = [dict(r) for r in con.execute("SELECT * FROM draft_rules_canonical")]
    findings = []

    def add(rule_id, check_name, detail):
        findings.append({"rule_id": rule_id, "check": check_name, "detail": detail})

    for r in rules:
        rid = r["rule_id"]
        text = " ".join(
            str(r[k] or "") for k in ("target_ref", "target_note", "parameters_json", "notes_ko")
        )
        if r["verdict"] not in vocab:
            add(rid, "verdict_not_in_vocabulary", r["verdict"])
        if r["verdict_otherwise"] and r["verdict_otherwise"] not in vocab:
            add(rid, "verdict_otherwise_free_text", r["verdict_otherwise"])
        if "jp_psychotropic_carry_limits.csv" in text:
            add(
                rid,
                "stale_reference",
                "NCD 영문표(81종) 참조 → 법령 표 jp_psychotropic_carry_limits_law.csv(82종)로 교체",
            )
        if re.search(
            r"목록 원문 (미수집|은 작업공간에 없음)|원문은 작업공간에 없음|목록은 세관 원문에 없음|성분 목록은 세관 원문에 없음",
            text,
        ):
            add(rid, "stale_reference", "목록이 이제 normalized/jp_no_quantity_lists.csv에 있음")
        if (
            re.search(r"경계 미확정|1개월분 이상", text)
            and r["canonical_id"] == "V5_usage_period_cap"
        ):
            add(
                rid,
                "contradicts_decision",
                "D4/원칙: 1개월분 '이내' 허용(경계 포함). '이상' 기준 쓰면 안 됨",
            )
        if "염/염기" in text and "미확정" in text:
            add(rid, "superseded_by_decision", "D1/D2로 염 환산·분모 확정")
        if (
            r["canonical_id"] == "V8_carrier_purpose_constraint"
            and r["verdict"] == "PROHIBITED"
            and not any(w in text for w in PROXY_WORDS)
        ):
            add(rid, "check_decision", "D8: 대리 휴대는 REQUIRES_REVIEW, 우편은 범위 밖")
        if r["confidence"] == "low" or r["verdict"] == "REQUIRES_REVIEW":
            add(rid, "unresolved", f"confidence={r['confidence']} verdict={r['verdict']}")

    overlaps = []
    for fam, pat in FAMILIES.items():
        members = [r for r in rules if re.search(pat, r["rule_id"])]
        if len(members) > 1:
            verdicts = {m["verdict"] for m in members}
            overlaps.append(
                {
                    "family": fam,
                    "rule_ids": [m["rule_id"] for m in members],
                    "domains": sorted({m["domain"] for m in members}),
                    "verdicts": sorted(verdicts),
                    "verdict_conflict": len(verdicts) > 1,
                }
            )
    return {"rules": len(rules), "findings": findings, "overlaps": overlaps}


def summary(result):
    """로그용 한 줄 요약."""
    counts = Counter(f["check"] for f in result["findings"])
    conflicts = sum(o["verdict_conflict"] for o in result["overlaps"])
    return f"{dict(counts)} overlap={len(result['overlaps'])} conflict={conflicts}"


def run(db_path, out_path=None):
    con = open_readonly(db_path)
    try:
        result = check(con)
    finally:
        con.close()
    if out_path:
        Path(out_path).parent.mkdir(parents=True, exist_ok=True)
        Path(out_path).write_text(
            json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8"
        )
    return result
