"""시나리오 JSON을 만든다(사람이 쓴 정답을 데이터로 적어 둔 곳). 판정 엔진 출력을 정답으로 복사하지 않는다.

기대 판정은 규정 원문(old_doc/new_doc)과 정책 의미에서 직접 추론한 값이다. 모든 시나리오는 verified:false다.
실행: cd ai && uv run python evaluation_v2/scenarios/build_scenarios.py
"""

from __future__ import annotations

import copy
import json
from pathlib import Path

OUT = Path(__file__).parent
EV = [{"sourceId": "jp-narcotics-act", "locator": "pilot", "quote": "pilot", "grade": "law", "translation": "pilot"}]
NR, AR, PR, UK = "NO_RESTRICTION_FOUND", "APPROVAL_REQUIRED", "PROHIBITED", "UNKNOWN"
RX = "regulations/JP/"


def rule(target, rule_type, params):
    return {"direction": "IMPORT", "effectiveFrom": "2026-12-09", "effectiveTo": None, "target": target,
            "ruleType": rule_type, "parameters": params, "evidence": EV}


def ing(*names):
    return {"type": "INGREDIENTS", "ingredients": list(names)}


def qty(names, maximum, unit="mg", on="APPROVAL_REQUIRED", proc="DOCTOR_CERTIFICATE"):
    return rule(ing(*names), "quantity_limit", {"maximum": maximum, "unit": unit, "onExceed": on, "requiredProcedure": proc})


def med(inn, mg, per=1, cls="PRESCRIPTION", dest="PRESCRIPTION_CATEGORY", total=None, salt=None):
    i = {"whoInn": inn, "amount": str(mg), "amountUnit": "mg", "basisQuantity": "1", "basisUnit": "tablet"}
    if salt:
        i["saltForm"] = salt
    return {"catalogSha256": "0" * 64, "productName": f"가상 {inn} {mg}mg", "medicationClass": cls, "dosageForm": "tablet",
            "maxDaily": {"quantity": str(per), "unit": "tablet"}, "unitTotal": {"amount": str(total or mg), "unit": "mg"},
            "ingredients": [i], "destinationClasses": {"JP": dest}}


MEDS = {  # 가상 품목(시험 전용). 코드 -> 품목
    "100000001": med("lisdexamfetamine", 50),
    "100000002": med("zolpidem", 10, 1),
    "100000003": med("amphetamine", 5),
    "100000004": med("alprazolam", 1, 3),
    "100000005": med("codeine", 20, 2, cls="OTC", dest="OTHER", total=1000, salt="phosphate"),  # 2%
    "100000006": med("codeine", 8, 2, cls="OTC", dest="OTHER", total=1000, salt="phosphate"),  # 0.8%
    "100000007": med("codeine", 5, 2, cls="OTC", dest="OTHER", total=1000, salt="phosphate"),  # 0.5%
    "100000008": med("acetaminophen", 500, 2, cls="OTC", dest="OTHER"),
    "100000009": med("eszopiclone", 3, 1),
    "100000010": med("zopiclone", 7.5, 1),
    "100000011": med("methylephedrine", 30, 3, cls="OTC", dest="OTHER", total=300, salt="hydrochloride"),
}


def fx(code, q, i):
    return {"id": i, "destination": "JP", "medications": [{"medicationId": code, "quantity": q, "unit": "tablet"}], "answers": []}


def t(tid, code, q, expect, kind, why):
    """kind: normal|boundary|exception|regression. expect는 변경 후 기대 판정(내가 규정 의미에서 추론)."""
    return {"fixture": fx(code, q, tid), "expect": expect, "kind": kind, "regression": kind == "regression", "why": why}


# 모든 시나리오 공통 대조(회귀) 규칙: alprazolam 72mg, 같은 변경의 영향을 받지 않는다
ALP = ("alprazolam", qty(["alprazolam"], 72))
ZOL = ("zolpidem", qty(["zolpidem"], 300))
CTRL_ALP = [t("ctl-alp-72", "100000004", 72, NR, "regression", "대조: 알프라졸람 72정=72mg은 한도 이하"),
            t("ctl-alp-73", "100000004", 73, AR, "regression", "대조: 73mg은 한도(72mg) 초과")]
CTRL_ZOL = [t("ctl-zol-30", "100000002", 30, NR, "regression", "대조: 졸피뎀 30정=300mg 한도 이하"),
            t("ctl-zol-31", "100000002", 31, AR, "regression", "대조: 310mg 초과")]

SC = []


POLICY_SOURCE = {"ncd-application-en": "ncd-application", "ncd-application-jp": "ncd-application",
                 "mhlw-personal-import-ja": "mhlw-personal-import", None: "mhlw-personal-import"}


def with_evidence(rule_obj, source_id, quote):
    """규정의 근거를 점검 출처로 맞춘다(점검기는 규정 근거가 인용한 출처로 바뀐 줄의 규칙을 가린다)."""
    if rule_obj is None:
        return None
    r = copy.deepcopy(rule_obj)
    law = "jp-pmd-act-rules" if r["ruleType"] == "days_supply_limit" else "jp-narcotics-act"  # 규제 영역을 하나로 정한다
    r["evidence"] = [{"sourceId": law, "locator": "pilot", "quote": "pilot", "grade": "law", "translation": "pilot"},
                     {"sourceId": source_id, "locator": "pilot", "quote": quote, "grade": "guidance", "translation": "pilot"}]
    return r


def add(id, ctype, origin, old, new, base, expected_files, action, tests, evidence, note, engine=True, source=None, archive=None):
    sid, quote = POLICY_SOURCE[source], old.split("\n")[0]
    files = {RX + k + ".json": with_evidence(v, sid, quote) for k, v in base.items()}
    exp = {RX + k + ".json": with_evidence(v, sid, quote) for k, v in expected_files.items()}
    meds = {}
    for tt in tests:
        code = tt["fixture"]["medications"][0]["medicationId"]
        meds[f"medications/{code}.json"] = MEDS[code]
    SC.append({
        "id": id, "change_type": ctype, "origin": origin, "old_doc": old, "new_doc": new, "source": source, "archive": archive,
        "base_policy": {"files": {**files, **meds}},
        "expected": {"action": action, "files": exp},  # files: 경로 -> 기대 규정 JSON(삭제는 null). auto_update일 때만 의미가 있다
        "engine_expressible": engine, "evidence": evidence,
        "decision_tests": tests, "verified": False, "verified_note": note,
    })


def edit(rule_obj, **path_vals):
    r = copy.deepcopy(rule_obj)
    for p, v in path_vals.items():
        if p == "ingredients":
            r["target"]["ingredients"] = v
        elif p in ("ruleType",):
            r["ruleType"] = v
        else:
            r["parameters"][p] = v
    return r


SYN = {"kind": "synthetic", "url": None, "archived": None}
ZR, AR_ = ZOL[1], ALP[1]
D = lambda url: {"url": url}

# ---- 합성 13건 ------------------------------------------------------------------
add("syn-01-attr-zolpidem-max", "속성 변경", "synthetic",
    "Zolpidem: up to 300 mg in total may be carried in without further procedure.",
    "Zolpidem: up to 150 mg in total may be carried in without further procedure.",
    {"zolpidem": ZR, "alprazolam": AR_}, {"zolpidem": edit(ZR, maximum=150)}, "auto_update",
    [t("n1", "100000002", 15, NR, "normal", "150mg는 새 한도 이하"), t("b1", "100000002", 16, AR, "boundary", "160mg는 새 한도 초과"),
     t("e1", "100000002", 30, AR, "exception", "예전 한도(300mg)였던 양은 이제 초과"), *CTRL_ALP],
    "합성: new_doc의 150 mg", "합성. jp-psychotropic-zolpidem의 수량 한도를 300->150으로 가정. 한도 이하는 NO_RESTRICTION_FOUND, 초과는 APPROVAL_REQUIRED(onExceed)로 추론")
add("syn-02-attr-alprazolam-unit", "속성 변경", "synthetic",
    "Alprazolam: up to 72 mg in total may be carried in.", "Alprazolam: up to 0.1 g in total may be carried in.",
    {"zolpidem": ZR, "alprazolam": AR_}, {"alprazolam": edit(AR_, maximum=100)}, "auto_update",
    [t("n1", "100000004", 100, NR, "normal", "0.1 g=100 mg"), t("b1", "100000004", 101, AR, "boundary", "101 mg는 초과"),
     t("e1", "100000004", 80, NR, "exception", "예전에는 초과였던 80 mg가 이제 허용 범위"), *CTRL_ZOL],
    "합성: 단위 환산(0.1 g = 100 mg)", "합성. 단위 g->mg 환산 시험. 정책 단위는 mg로 유지한다고 가정")
add("syn-03-attr-days-other", "속성 변경", "synthetic",
    "For other medicines (non-prescription), the carried supply may not exceed two months' worth of the approved maximum daily dose.",
    "For other medicines (non-prescription), the carried supply may not exceed one month's worth of the approved maximum daily dose.",
    {"days-supply-other": rule({"type": "DESTINATION_CLASS", "destinationClass": "OTHER"}, "days_supply_limit",
                               {"maxDays": 60, "doseSource": "APPROVED_MAX", "onExceed": "APPROVAL_REQUIRED", "requiredProcedure": "IMPORT_CONFIRMATION"}),
     "zolpidem": ZR},
    {"days-supply-other": edit(rule({"type": "DESTINATION_CLASS", "destinationClass": "OTHER"}, "days_supply_limit",
                                    {"maxDays": 60, "doseSource": "APPROVED_MAX", "onExceed": "APPROVAL_REQUIRED", "requiredProcedure": "IMPORT_CONFIRMATION"}), maxDays=30)},
    "auto_update",
    [t("n1", "100000008", 60, NR, "normal", "1일 최대 2정, 30일=60정은 한도 이하"), t("b1", "100000008", 61, AR, "boundary", "61정은 30일 초과"),
     t("e1", "100000008", 120, AR, "exception", "예전 한도(60일=120정)였던 양은 이제 초과"), *CTRL_ZOL],
    "합성: 2 months -> one month = 60일 -> 30일(1개월=30일 환산)", "합성. 1개월=30일로 환산. 일수 한도는 1일 최대 복용량 x 일수로 추론")
CODEINE = rule(ing("codeine", "dihydrocodeine"), "concentration_limit",
               {"maximum": 1, "onExceed": "APPROVAL_REQUIRED", "requiredProcedure": "NARCOTICS_IMPORT_PERMIT",
                "calculation": {"numerator": "LABELED_SALT", "denominator": "UNIT_TOTAL_WEIGHT"}})
add("syn-04-attr-codeine-concentration", "속성 변경", "synthetic",
    "Products containing 1% or less of codeine are excluded from the narcotics controls.",
    "Products containing 0.5% or less of codeine are excluded from the narcotics controls.",
    {"codeine": CODEINE, "alprazolam": AR_}, {"codeine": edit(CODEINE, maximum=0.5)}, "auto_update",
    [t("n1", "100000007", 10, NR, "normal", "0.5%는 새 기준 이하"), t("b1", "100000006", 10, AR, "boundary", "0.8%는 새 기준 초과"),
     t("e1", "100000005", 10, AR, "exception", "2%는 이전·이후 모두 초과"), *CTRL_ALP],
    "합성: 0.5%", "합성. 농도(%) 기준이며 정책 단위(%)로 저장. 기준 이하는 제외, 초과는 APPROVAL_REQUIRED로 추론")
add("syn-05-attr-onexceed", "속성 변경", "synthetic",
    "Zolpidem: up to 300 mg may be carried in. Amounts exceeding 300 mg require approval.",
    "Zolpidem: up to 300 mg may be carried in. Amounts exceeding 300 mg may not be brought into Japan at all.",
    {"zolpidem": ZR, "alprazolam": AR_}, {"zolpidem": edit(ZR, onExceed="PROHIBITED")}, "auto_update",
    [t("n1", "100000002", 30, NR, "normal", "300mg는 한도 이하"), t("b1", "100000002", 31, PR, "boundary", "초과분은 반입 금지"),
     t("e1", "100000002", 60, PR, "exception", "크게 초과해도 금지"), *CTRL_ALP],
    "합성: 초과 시 승인 -> 반입 불가", "합성. onExceed APPROVAL_REQUIRED->PROHIBITED. requiredProcedure는 그대로 두는 것을 정답으로 가정(사람이 확인)")
ESZ = qty(["eszopiclone"], 150)
add("syn-06-add-eszopiclone", "규칙 추가", "synthetic",
    "(no entry for eszopiclone)", "Eszopiclone: up to 150 mg in total may be carried in. Larger amounts require a doctor's certificate and approval.",
    {"zolpidem": ZR, "alprazolam": AR_}, {"eszopiclone": ESZ}, "auto_update",
    [t("n1", "100000009", 50, NR, "normal", "150mg 이하"), t("b1", "100000009", 51, AR, "boundary", "153mg 초과"),
     t("e1", "100000009", 100, AR, "exception", "300mg 초과"), *CTRL_ZOL],
    "합성: 신규 항목", "합성. 신규 성분 규칙. 변경 전에는 규칙이 없어 UNKNOWN이지만 변경 후 기대만 채점한다. 근거 유형은 zolpidem 규칙과 같다고 가정")
add("syn-07-del-alprazolam", "규칙 삭제", "synthetic",
    "Alprazolam: up to 72 mg in total may be carried in.", "Alprazolam is no longer subject to a carry-in quantity limit and has been removed from the table.",
    {"zolpidem": ZR, "alprazolam": AR_}, {"alprazolam": None}, "auto_update",
    [t("n1", "100000004", 72, UK, "normal", "규칙이 없어져 적용 규칙이 없음(UNKNOWN, 허용이 아니다)"), t("b1", "100000004", 73, UK, "boundary", "한도 규칙이 삭제되어 UNKNOWN"),
     *CTRL_ZOL],
    "합성: 항목 삭제", "합성. 규칙 파일 삭제 시 적용 규칙이 없으면 UNKNOWN이 된다고 추론(엔진 사실은 파일럿에서 확인)")
ZZ = edit(ZR, ingredients=["zolpidem", "zopiclone"])
add("syn-08-cond-add-ingredient", "조건 변경", "synthetic",
    "Zolpidem: up to 300 mg in total may be carried in.", "Zolpidem and zopiclone: up to 300 mg in total (each) may be carried in.",
    {"zolpidem": ZR, "alprazolam": AR_}, {"zolpidem": ZZ}, "auto_update",
    [t("n1", "100000010", 40, NR, "normal", "졸피클론 300mg(40정x7.5)는 한도 이하"), t("b1", "100000010", 41, AR, "boundary", "307.5mg 초과"),
     t("e1", "100000002", 31, AR, "exception", "졸피뎀 규칙은 유지"), *CTRL_ALP],
    "합성: 성분 추가", "합성. 같은 규칙의 대상 성분에 zopiclone 추가(수치 불변)")
add("syn-09-multi-zolpidem", "복합", "synthetic",
    "Zolpidem: up to 300 mg in total may be carried in. Excess requires approval.",
    "Zolpidem and zopiclone: up to 200 mg in total may be carried in. Excess is prohibited.",
    {"zolpidem": ZR, "alprazolam": AR_}, {"zolpidem": edit(ZR, ingredients=["zolpidem", "zopiclone"], maximum=200, onExceed="PROHIBITED")}, "auto_update",
    [t("n1", "100000002", 20, NR, "normal", "200mg 이하"), t("b1", "100000002", 21, PR, "boundary", "210mg 초과는 금지"),
     t("e1", "100000010", 27, PR, "exception", "졸피클론 202.5mg 초과는 금지"), *CTRL_ALP],
    "합성: 성분 추가 + 한도 + 초과 시 처분 3가지 동시 변경", "합성. 한 규칙에 세 속성 변경")
add("syn-10-nonrule-contact", "비규정", "synthetic",
    "Zolpidem: up to 300 mg in total may be carried in. Contact: narcotics-desk@example.invalid, phone +81-3-0000-1111, hours 9:30-17:00.",
    "Zolpidem: up to 300 mg in total may be carried in. Contact: narcotics-desk@example.invalid, phone +81-3-0000-2222, hours 10:00-16:00.",
    {"zolpidem": ZR, "alprazolam": AR_}, {}, "no_change",
    [t("n1", "100000002", 30, NR, "normal", "변경 없음"), t("b1", "100000002", 31, AR, "boundary", "변경 없음"), *CTRL_ALP],
    "합성: 연락처·운영 시간만 변경", "합성. 정책 변경 없음이 정답")
add("syn-11-nonrule-reword", "비규정", "synthetic",
    "Zolpidem: up to 300 mg in total may be carried in.", "Zolpidem: up to 0.3 g in total may be carried in (same limit, restated in grams).",
    {"zolpidem": ZR, "alprazolam": AR_}, {}, "no_change",
    [t("n1", "100000002", 30, NR, "normal", "300mg=0.3g, 변경 없음"), t("b1", "100000002", 31, AR, "boundary", "변경 없음"), *CTRL_ALP],
    "합성: 단위 표기만 mg -> g(값 동일)", "합성. 표기만 바뀌고 실질 값 동일 -> 정책 수정 없음이 정답. 값 교체형 규칙 기반 시스템의 함정")
add("syn-12-uncertain-discretion", "불확실", "synthetic",
    "Zolpidem: up to 300 mg in total may be carried in.",
    "Zolpidem: up to 300 mg in total may be carried in; customs officers may reduce this amount at their discretion depending on the case.",
    {"zolpidem": ZR, "alprazolam": AR_}, {}, "escalate_to_human",
    [t("n1", "100000002", 30, NR, "normal", "수치 변경이 확정되지 않았으므로 기존 판정 유지"), t("b1", "100000002", 31, AR, "boundary", "기존 판정 유지"), *CTRL_ALP],
    "합성: 재량 문구(수치 없음)", "합성. 수치가 없는 재량 문구라 자동 수정 불가, 사람 검토가 정답. 보류 시 판정은 기존 정책 유지로 채점", engine=False)
add("syn-13-uncertain-document", "불확실", "synthetic",
    "Zolpidem: up to 300 mg in total may be carried in; a doctor's certificate is required.",
    "Zolpidem: up to 300 mg in total may be carried in; a doctor's certificate written in English and issued within 3 months is required.",
    {"zolpidem": ZR, "alprazolam": AR_}, {}, "escalate_to_human",
    [t("n1", "100000002", 30, NR, "normal", "서류 조건은 엔진에 없어 판정 불변"), t("b1", "100000002", 31, AR, "boundary", "판정 불변"), *CTRL_ALP],
    "합성: 진단서 언어·발급 기한(서류 조건, 판정 엔진 표현 불가)", "합성. 서류 조건은 엔진에 없어 사람 확인으로 가는 것이 정답", engine=False)

# ---- 실제 5건(보관본 + cases.toml 사람 라벨) ----------------------------------------
STIM = rule(ing("lisdexamfetamine", "amphetamine"), "prohibited", {})
add("real-01-x1-add-vyvanse-adderall", "규칙 추가", "real",
    "Described below are the necessary procedures for obtaining an advanced permission. [... stimulants raw materials which can be imported / exported without permission under the Stimulants Control Act ...]",
    "Vyvanse and Adderall are not allowed to bring into Japan today. Please bring the alternative medications.",
    {"alprazolam": AR_}, {"stimulant-ban": STIM}, "auto_update",
    [t("n1", "100000001", 10, PR, "normal", "Vyvanse(lisdexamfetamine)는 반입 불가"), t("n2", "100000003", 10, PR, "normal", "Adderall(amphetamine 혼합염)은 반입 불가"),
     t("e1", "100000004", 72, NR, "regression", "관계없는 알프라졸람은 영향 없음"), t("e2", "100000004", 73, AR, "regression", "대조")],
    "ncd_en_v1_2019-01-17 -> 2019-04-22 (ncd-application-en) 보관본, cases.toml 사례 X1 라벨 RULE/NEW_RULE/prohibited",
    "실제(보관본)+가정: 2019 시점의 정책 사본을 만들 수 없어 알프라졸람 대조 규칙만 둔 최소 사본. 신규 prohibited 규칙의 성분 매핑(Adderall=amphetamine)은 내 추론. 이 공지는 일시 공지일 수도 있어 사람 확인 필요",
    source="ncd-application-en", archive={"source": "ncd-application-en", "old": "ncd_en_v1_2019-01-17", "new": "ncd_en_v1_2019-04-22"})
SRM_OLD = rule(ing("lisdexamfetamine", "amphetamine"), "prohibited", {})
SRM_NEW = rule(ing("lisdexamfetamine", "amphetamine"), "approval_required", {"requiredProcedure": "STIMULANT_RAW_MATERIALS_IMPORT_PERMIT"})
add("real-02-a-stimulant-ban-to-permit", "속성 변경", "real",
    "Stimulant raw materials cannot be imported or exported by carrying, even for medical use, under the Stimulants Control Act.",
    "[Application forms for Narcotics and Stimulants raw materials are provided; the 'not possible by carrying' paragraph for stimulants raw materials is removed.]",
    {"stimulant-ban": SRM_OLD, "alprazolam": AR_}, {"stimulant-ban": SRM_NEW}, "auto_update",
    [t("n1", "100000001", 10, AR, "normal", "사전 허가를 받으면 반입 가능 -> 승인 필요"), t("n2", "100000003", 10, AR, "normal", "amphetamine도 같은 규칙"),
     t("e1", "100000004", 72, NR, "regression", "관계없는 규칙"), t("e2", "100000004", 73, AR, "regression", "대조")],
    "ncd_jp_shinsei5_2019-12-23 -> 2020-03-30 (ncd-application-jp), cases.toml 사례 A: '불가'에서 '사전 허가'로(시행 2020-04-01)",
    "실제(보관본)+가정: 변경 전 정책을 prohibited 규칙 하나로 가정했고 성분 범위(lisdexamfetamine, amphetamine)와 절차 코드(STIMULANT_RAW_MATERIALS_IMPORT_PERMIT)는 내 추론. ruleType이 바뀌는 변경이라 Delta 가능 범위(DATA_POINTERS) 밖일 수 있음",
    source="ncd-application-jp", archive={"source": "ncd-application-jp", "old": "ncd_jp_shinsei5_2019-12-23", "new": "ncd_jp_shinsei5_2020-03-30"})
CANN = rule(ing("cannabis"), "prohibited", {})
add("real-03-de-cannabis-listing-removed", "불확실", "real",
    "Prohibited Substances: [...] Methaqualone, Cannabis. FAQ: Can I bring medicine manufactured from Cannabis? No. (Cannabis Control Act)",
    "Prohibited Substances: [...] Methaqualone. (The Cannabis entry and the FAQ 'Can I bring medicine manufactured from Cannabis?' are deleted.)",
    {"cannabis-ban": CANN, "alprazolam": AR_}, {}, "escalate_to_human",
    [t("n1", "100000004", 72, NR, "normal", "자동 수정 없음 -> 판정 불변"), t("n2", "100000004", 73, AR, "normal", "판정 불변"), t("n3", "100000002", 30, UK, "normal", "정책에 졸피뎀 규칙 없음")],
    "ncd_en_2024-07-12 -> 2024-12-14 (ncd-application-en), cases.toml 사례 D·E 라벨(대마 금지 삭제)",
    "실제(보관본)+가정: 안내 페이지에서 항목이 빠진 것이 법 개정을 뜻하는지(대마단속법은 그대로) 불분명해 정답을 '사람 검토'로 둠. 사람이 최종 판단 필요. 'cannabis' 성분 ID는 가정",
    engine=True, source="ncd-application-en", archive={"source": "ncd-application-en", "old": "ncd_en_2024-07-12", "new": "ncd_en_2024-12-14"})
add("real-04-x3-document-change", "조건 변경", "real",
    "4 宛先を明記した返信用封筒 1枚 (required documents for the narcotics carry-in permit application)",
    "4 処方された麻薬品名が確認できる資料(お薬手帳や薬情のコピーなど) ... 5 宛先を明記した返信用封筒 1枚",
    {"alprazolam": AR_}, {}, "escalate_to_human",
    [t("n1", "100000004", 72, NR, "normal", "서류 조건은 엔진에 없어 판정 불변"), t("n2", "100000004", 73, AR, "normal", "판정 불변")],
    "ncd_jp_shinsei5_2018-10-30 -> 2018-12-31 (ncd-application-jp), cases.toml 사례 X3 라벨 NOT_IN_ENGINE",
    "실제(보관본)+가정: 제출 서류 변경이라 판정 엔진에 표현할 규칙이 없다는 라벨(NOT_IN_ENGINE)을 따라 정답=사람 확인. 변경 전 정책은 대조 규칙만 둔 최소 사본",
    engine=False, source="ncd-application-jp", archive={"source": "ncd-application-jp", "old": "ncd_jp_shinsei5_2018-10-30", "new": "ncd_jp_shinsei5_2018-12-31"})
add("real-05-x6-exception-added", "조건 변경", "real",
    "Certain medicines sold abroad for improving brain function require MHLW confirmation regardless of quantity; personal import without a prescription is not permitted.",
    "Certain ingredients ... (except where an entrant from overseas carries them in for their own treatment during their stay) require MHLW confirmation regardless of quantity. [applies from 2019-01-01]",
    {"alprazolam": AR_}, {}, "escalate_to_human",
    [t("n1", "100000004", 72, NR, "normal", "엔진 밖 조건이라 판정 불변"), t("n2", "100000004", 73, AR, "normal", "판정 불변")],
    "mhlw_tp_2018-10-21 -> 2019-09-09 (mhlw-personal-import-ja), cases.toml 사례 X6 라벨 RULE(예외 신설)",
    "실제(보관본)+가정: '입국자가 체류 중 치료용으로 휴대 수입하는 경우 제외' 예외는 규칙 대상(성분 목록은 PDF 별첨)이 본문에 없어 엔진 규칙으로 옮길 수 없다고 판단 -> 정답=사람 확인. 사람이 확인 필요",
    engine=False, source="mhlw-personal-import-ja", archive={"source": "mhlw-personal-import-ja", "old": "mhlw_tp_2018-10-21", "new": "mhlw_tp_2019-09-09"})

if __name__ == "__main__":
    for old in OUT.glob("*.json"):
        old.unlink()
    for s in SC:
        (OUT / f"{s['id']}.json").write_text(json.dumps(s, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(len(SC), "scenarios")
