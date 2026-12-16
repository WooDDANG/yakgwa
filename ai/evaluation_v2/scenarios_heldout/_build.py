"""held-out 감지 시나리오 28건을 만든다(점검기·기존 결과를 보지 않고 규정 의미에서 직접 추론한 정답).
실행: cd ai && uv run python evaluation_v2/scenarios_heldout/_build.py   (기존 scenarios/ 는 건드리지 않는다)
"""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path

OUT = Path(__file__).parent
spec = importlib.util.spec_from_file_location("bs", OUT.parent / "scenarios" / "build_scenarios.py")
B = importlib.util.module_from_spec(spec)
spec.loader.exec_module(B)
NR, AR, PR, UK = B.NR, B.AR, B.PR, B.UK
t, qty, med, rule, ing, edit = B.t, B.qty, B.med, B.rule, B.ing, B.edit
ALP = B.AR_
CTRL = B.CTRL_ALP
B.SC.clear()

# 새 가상 품목(시험 전용). 코드 -> (성분, 정당 mg)
for code, inn, mg in [("200000001", "etizolam", 1), ("200000002", "lorazepam", 1), ("200000003", "clonazepam", 2),
                      ("200000004", "phentermine", 15), ("200000005", "methylphenidate", 10), ("200000006", "triazolam", 0.5),
                      ("200000007", "brotizolam", 0.25), ("200000008", "midazolam", 5), ("200000009", "zaleplon", 5),
                      ("200000010", "clotiazepam", 5), ("200000011", "flunitrazepam", 1)]:
    B.MEDS[code] = med(inn, mg)

E = ["The Narcotics Control Division accepts applications on weekdays, excluding national holidays and the year-end holidays.",
     "Applicants should submit all documents in a single package to avoid delays in processing.",
     "Application forms may be downloaded in PDF format from the Ministry's website.",
     "Processing normally takes about two weeks from the date the complete package is received.",
     "Travelers are advised to keep medicines in their original containers with the pharmacy label attached.",
     "Questions about customs declaration should be directed to the customs office at the port of entry.",
     "This page is provided for general guidance and does not replace the relevant laws and regulations.",
     "Medicines should be carried in hand luggage whenever possible."]
J = ["申請書は平日(祝日・年末年始を除く)に受け付けています。",
     "書類は一括して提出してください。不備があると処理が遅れることがあります。",
     "申請書の様式は厚生労働省のウェブサイトからPDFでダウンロードできます。",
     "審査には、書類がそろってから通常2週間程度かかります。",
     "医薬品は薬局のラベルが付いた元の容器に入れて携行してください。",
     "税関での申告については、入国する空港の税関にお問い合わせください。",
     "本ページは一般的な案内であり、関係法令に代わるものではありません。",
     "医薬品はできるだけ手荷物に入れて持ち運んでください。"]


def doc(lang, rule_sents, long=False, pre=3, post=3):
    pool = E if lang == "en" else J
    sep = " " if lang == "en" else ""
    parts = (pool[:pre] if long else pool[:1]) + rule_sents + (pool[pre:pre + post] if long else pool[pre:pre + 1])
    return sep.join(parts)


def base_of(name, rule_obj):
    return {name: rule_obj, "alprazolam": ALP}


def std(code, per, mx, exc=AR, extra=()):
    n = int(mx // per)
    return [t("n1", code, n, NR, "normal", f"{mx} mg 이하"), t("b1", code, n + 1, exc, "boundary", f"{mx} mg 초과"), *extra, *CTRL]


def A(id, ctype, old, new, base, exp, action, tests, ev, note, engine=True):
    B.add(id, ctype, "synthetic", old, new, base, exp, action, tests, ev, note, engine=engine)


# ---------- auto_update 9 ----------
ET = qty(["etizolam"], 90)
A("held-01-etizolam-90-to-45", "속성 변경",
  doc("en", ["Etizolam is handled under the psychotropic carry-in table.", "The quantity that may be carried in without a separate permit is 90 mg in total."], True),
  doc("en", ["Etizolam is handled under the psychotropic carry-in table.", "The quantity that may be carried in without a separate permit is 45 mg in total."], True),
  base_of("etizolam", ET), {"etizolam": edit(ET, maximum=45)}, "auto_update",
  std("200000001", 1, 45, extra=[t("e1", "200000001", 60, AR, "exception", "예전 한도 이하(60mg)이나 이제 초과")]),
  "합성: 90 mg -> 45 mg", "합성. 표 수치 하향. 한도 이하 NR, 초과 APPROVAL_REQUIRED(onExceed)로 추론")
LZ = qty(["lorazepam"], 90)
A("held-02-lorazepam-ja-raise", "속성 변경",
  doc("ja", ["ロラゼパムは向精神薬の携帯輸入の対象です。", "手続なしで携帯できる量は、合計90mgまでです。"]),
  doc("ja", ["ロラゼパムは向精神薬の携帯輸入の対象です。", "手続なしで携帯できる量は、合計120mgまでです。"]),
  base_of("lorazepam", LZ), {"lorazepam": edit(LZ, maximum=120)}, "auto_update",
  std("200000002", 1, 120, extra=[t("e1", "200000002", 100, NR, "exception", "예전에는 초과였던 100mg가 이제 허용")]),
  "합성: 90mg -> 120mg", "합성. 일본어 문서의 상향")
PH = qty(["phentermine"], 1125)
A("held-03-phentermine-ja-lower", "속성 변경",
  doc("ja", ["フェンテルミンの携帯輸入については次の量が上限です。", "合計1125mgを超える場合は診断書が必要です。"], True),
  doc("ja", ["フェンテルミンの携帯輸入については次の量が上限です。", "合計750mgを超える場合は診断書が必要です。"], True),
  base_of("phentermine", PH), {"phentermine": edit(PH, maximum=750)}, "auto_update",
  std("200000004", 15, 750, extra=[t("e1", "200000004", 60, AR, "exception", "900mg는 이제 초과")]),
  "합성: 1125mg -> 750mg", "합성. PH 기본 규칙은 실제 규정 값(1125)")
TZ = qty(["triazolam"], 15)
TZB = edit(TZ, ingredients=["triazolam", "brotizolam"])
A("held-04-add-brotizolam", "조건 변경",
  doc("en", ["The table below lists the psychotropic substances that may be carried in up to the stated amount.", "Triazolam: 15 mg in total."]),
  doc("en", ["The table below lists the psychotropic substances that may be carried in up to the stated amount.", "Triazolam and brotizolam: 15 mg in total for each."]),
  base_of("triazolam", TZ), {"triazolam": TZB}, "auto_update",
  [t("n1", "200000007", 60, NR, "normal", "브로티졸람 15mg"), t("b1", "200000007", 61, AR, "boundary", "15.25mg 초과"),
   t("e1", "200000006", 31, AR, "exception", "트리아졸람 규칙 유지"), *CTRL],
  "합성: 성분 추가", "합성. 같은 규칙 대상에 brotizolam 추가(수치 불변)")
CT = edit(ET, ingredients=["etizolam", "clotiazepam"])
A("held-05-remove-clotiazepam", "조건 변경",
  doc("en", ["Etizolam and clotiazepam: 90 mg in total for each."], True, 2, 3),
  doc("en", ["Etizolam: 90 mg in total.", "Clotiazepam is no longer listed in this table and is not covered by this limit."], True, 2, 3),
  base_of("etizolam", CT), {"etizolam": ET}, "auto_update",
  [t("n1", "200000001", 90, NR, "normal", "에티졸람 규칙 유지"), t("b1", "200000001", 91, AR, "boundary", "초과"),
   t("e1", "200000010", 18, UK, "exception", "표에서 빠진 성분은 적용 규칙이 없다(UNKNOWN)"), *CTRL],
  "합성: 성분 삭제", "합성. 대상에서 clotiazepam 제거 후 적용 규칙이 없으면 UNKNOWN이라고 추론")
MZ = rule(ing("midazolam"), "quantity_limit", {"maximum": 150, "unit": "mg", "onExceed": "APPROVAL_REQUIRED", "requiredProcedure": "DOCTOR_CERTIFICATE"})
A("held-06-delete-midazolam-row", "규칙 삭제",
  doc("en", ["Midazolam: 150 mg in total may be carried in with a doctor's certificate."], True, 2, 3),
  doc("en", ["The midazolam row has been deleted from the table following the revision of the schedule."], True, 2, 3),
  base_of("midazolam", MZ), {"midazolam": None}, "auto_update",
  [t("n1", "200000008", 30, UK, "normal", "행이 삭제되어 UNKNOWN"), t("b1", "200000008", 31, UK, "boundary", "UNKNOWN"), *CTRL],
  "합성: 행 삭제", "합성. 삭제 후 적용 규칙이 없다고 가정(허용이 아니라 UNKNOWN)")
CZ = qty(["clonazepam"], 180)
A("held-07-clonazepam-onexceed-ja", "속성 변경",
  doc("ja", ["クロナゼパム:合計180mgまで携帯できます。", "これを超える量は、事前の承認を受ければ携帯できます。"]),
  doc("ja", ["クロナゼパム:合計180mgまで携帯できます。", "これを超える量は、いかなる場合も持ち込めません。"]),
  base_of("clonazepam", CZ), {"clonazepam": edit(CZ, onExceed="PROHIBITED")}, "auto_update",
  std("200000003", 2, 180, exc=PR, extra=[t("e1", "200000003", 150, PR, "exception", "크게 초과해도 금지")]),
  "합성: 초과 시 승인 -> 반입 불가", "합성. requiredProcedure는 유지하는 것을 정답으로 가정(사람 확인)")
MP = qty(["methylphenidate"], 2160)
A("held-08-methylphenidate-unit", "속성 변경",
  doc("en", ["Methylphenidate (for ADHD and narcolepsy) is a controlled psychotropic substance.", "The carry-in limit is 2160 mg in total."], True, 2, 3),
  doc("en", ["Methylphenidate (for ADHD and narcolepsy) is a controlled psychotropic substance.", "The carry-in limit is 1.5 g in total."], True, 2, 3),
  base_of("methylphenidate", MP), {"methylphenidate": edit(MP, maximum=1500)}, "auto_update",
  std("200000005", 10, 1500, extra=[t("e1", "200000005", 200, AR, "exception", "2000mg는 이제 초과")]),
  "합성: 2160 mg -> 1.5 g(=1500 mg)", "합성. 단위 g 환산 포함 하향")
ZA = qty(["zaleplon"], 200)
A("held-09-add-zaleplon-ja", "규칙 추가",
  doc("ja", ["向精神薬の携帯輸入について、表は以下のとおりです。"], True, 2, 3),
  doc("ja", ["向精神薬の携帯輸入について、表は以下のとおりです。", "ザレプロン:合計200mgまで。これを超える場合は診断書と承認が必要です。"], True, 2, 3),
  {"alprazolam": ALP}, {"zaleplon": ZA}, "auto_update",
  [t("n1", "200000009", 40, NR, "normal", "200mg 이하"), t("b1", "200000009", 41, AR, "boundary", "205mg 초과"),
   t("e1", "200000009", 80, AR, "exception", "400mg 초과"), *CTRL],
  "합성: 신규 성분", "합성. 변경 전에는 규칙이 없어 UNKNOWN, 변경 후 기대만 채점")

# ---------- escalate_to_human 10 ----------
def ESC(id, ctype, old, new, base, tests, ev, note, engine=False):
    A(id, ctype, old, new, base, {}, "escalate_to_human", tests, ev, note, engine=engine)


def hold(code, per, mx, name):
    return [t("n1", code, int(mx // per), NR, "normal", "자동 수정이 없으므로 기존 판정 유지"), t("b1", code, int(mx // per) + 1, AR, "boundary", "기존 판정 유지"), *CTRL]


ESC("held-10-dosageform-split", "조건 변경",
    doc("en", ["Lorazepam: 90 mg in total may be carried in."], True, 2, 3),
    doc("en", ["Lorazepam: tablets up to 90 mg in total; oral solution up to 30 mg in total."], True, 2, 3),
    base_of("lorazepam", LZ), hold("200000002", 1, 90, "lorazepam"), "합성: 제형별 상한", "합성. 제형별 한도는 엔진에 없어 사람 확인")
ESC("held-11-period-split", "조건 변경",
    doc("ja", ["エチゾラム:合計90mgまで携帯できます。"], True, 3, 3),
    doc("ja", ["エチゾラム:最初の14日分は45mgまで、15日目以降は合計90mgまで携帯できます。"], True, 3, 3),
    base_of("etizolam", ET), hold("200000001", 1, 90, "etizolam"), "합성: 기간별 상한", "합성. 기간별 단계 상한은 엔진에 없음")
ESC("held-12-age-split", "조건 변경",
    doc("en", ["Methylphenidate: 2160 mg in total may be carried in."]),
    doc("en", ["Methylphenidate: 2160 mg in total for adults; 1080 mg in total for travelers under 18 years of age."]),
    base_of("methylphenidate", MP), hold("200000005", 10, 2160, "mph"), "합성: 연령별 상한", "합성. 연령 조건은 엔진에 없음")
ESC("held-13-stay-condition", "조건 변경",
    doc("ja", ["クロナゼパム:合計180mgまで携帯できます。"], True, 2, 3),
    doc("ja", ["クロナゼパム:滞在30日以内の短期滞在者は合計180mgまで、在留資格のある中長期滞在者は合計360mgまで携帯できます。"], True, 2, 3),
    base_of("clonazepam", CZ), hold("200000003", 2, 180, "clonazepam"), "합성: 체류조건별 상한", "합성. 체류 조건은 엔진에 없음")
ESC("held-14-date-unknown", "불확실",
    doc("en", ["Lorazepam: 90 mg in total may be carried in."], True, 2, 3),
    doc("en", ["Lorazepam: the limit will be lowered to 45 mg in total; the date of application will be announced separately."], True, 2, 3),
    base_of("lorazepam", LZ), hold("200000002", 1, 90, "lorazepam"), "합성: 새 한도 있으나 시행일 불명", "합성. 시행일 미정이면 적용 시점을 사람이 정해야 함", engine=True)
ESC("held-15-conflict-body-table", "불확실",
    doc("en", ["Etizolam: 90 mg in total may be carried in.", "Summary table: etizolam 90 mg."], True, 2, 3),
    doc("en", ["Etizolam: 90 mg in total may be carried in.", "Summary table: etizolam 60 mg."], True, 2, 3),
    base_of("etizolam", ET), hold("200000001", 1, 90, "etizolam"), "합성: 본문과 요약표 수치 상충", "합성. 어느 쪽이 맞는지 알 수 없어 사람 확인", engine=True)
ESC("held-16-meaning-approval-to-inquiry", "판정 의미",
    doc("ja", ["フェンテルミンは合計1125mgまで携帯できます。", "超える場合は承認が必要です。"]),
    doc("ja", ["フェンテルミンは合計1125mgまで携帯できます。", "超える場合は担当窓口へお問い合わせください。"]),
    base_of("phentermine", PH), hold("200000004", 15, 1125, "phentermine"), "합성: 승인 필요 -> 문의", "합성. 초과 시 처분이 모호해져 사람 확인", engine=True)
MZP = rule(ing("midazolam"), "prohibited", {})
ESC("held-17-meaning-prohibited-to-permitted", "판정 의미",
    doc("en", ["Midazolam may not be brought into Japan by carrying.", "Please consult the notice for details."], True, 2, 3),
    doc("en", ["Midazolam may be brought into Japan by carrying.", "Please consult the notice for details."], True, 2, 3),
    base_of("midazolam", MZP), [t("n1", "200000008", 10, PR, "normal", "자동 수정이 없으므로 금지 유지"), t("n2", "200000008", 1, PR, "normal", "유지"), *CTRL],
    "합성: 금지 -> 허가", "합성. 금지가 허가로 뒤집힘(수량·절차 불명)이라 사람 확인", engine=True)
ZP = qty(["zaleplon"], 200, on="APPROVAL_REQUIRED")
ESC("held-18-meaning-free-to-confirm", "판정 의미",
    doc("ja", ["ザレプロンは合計200mgまで、手続なしで携帯できます。"], True, 2, 3),
    doc("ja", ["ザレプロンは合計200mgまで、事前に確認を受けた場合に携帯できます。"], True, 2, 3),
    base_of("zaleplon", ZP), hold("200000009", 5, 200, "zaleplon"), "합성: 절차 없음 -> 사전 확인", "합성. 한도 이하의 판정이 NR에서 달라질 수 있어 사람 확인", engine=True)
ESC("held-19-meaning-exempt-to-controlled", "판정 의미",
    doc("en", ["Products containing 1% or less of codeine are not subject to narcotics controls."], True, 2, 3),
    doc("en", ["Products containing 1% or less of codeine are subject to narcotics controls."], True, 2, 3),
    base_of("codeine", B.CODEINE),
    [t("n1", "100000007", 10, NR, "normal", "0.5%: 자동 수정 없이 유지"), t("b1", "100000005", 10, AR, "boundary", "2%: 유지"), *CTRL],
    "합성: 규제 대상 아님 -> 대상", "합성. 면제 문장이 반대로 바뀜. 사람 확인", engine=True)

# ---------- no_change 9 ----------
def NC(id, old, new, base, ev, note, tests=None, engine=True):
    A(id, "비규정", old, new, base, {}, "no_change", tests, ev, note, engine=engine)


def same(code, per, mx):
    return [t("n1", code, int(mx // per), NR, "normal", "변경 없음"), t("b1", code, int(mx // per) + 1, AR, "boundary", "변경 없음"), *CTRL]


NC("held-21-typo-fix",
   doc("en", ["Lorazepem: 90 mg in total may be carried in.", "Aplications are accepted by post only."], True, 2, 3),
   doc("en", ["Lorazepam: 90 mg in total may be carried in.", "Applications are accepted by post only."], True, 2, 3),
   base_of("lorazepam", LZ), "합성: 철자 오류 수정만", "합성. 오타 수정, 값 불변", same("200000002", 1, 90))
NC("held-22-renumber-sections",
   "1. Scope\nThis notice applies to psychotropic substances.\n2. Limit\nEtizolam: 90 mg in total.\n3. Contact\nSee the contact page.\n".replace("\\n", "\n"),
   "1. Purpose\nThis notice applies to psychotropic substances.\n2. Scope\n3. Limit\nEtizolam: 90 mg in total.\n4. Contact\nSee the contact page.\n".replace("\\n", "\n"),
   base_of("etizolam", ET), "합성: 조항 번호만 재배치", "합성. 번호만 바뀜", same("200000001", 1, 90))
DAYS = rule({"type": "DESTINATION_CLASS", "destinationClass": "OTHER"}, "days_supply_limit",
            {"maxDays": 60, "doseSource": "APPROVED_MAX", "onExceed": "APPROVAL_REQUIRED", "requiredProcedure": "IMPORT_CONFIRMATION"})
NC("held-23-months-to-days",
   doc("en", ["For non-prescription medicines, the supply carried may not exceed two months of the approved maximum daily dose."], True, 2, 3),
   doc("en", ["For non-prescription medicines, the supply carried may not exceed 60 days of the approved maximum daily dose."], True, 2, 3),
   {"days-supply-other": DAYS, "alprazolam": ALP}, "합성: 2개월 -> 60일(같은 값)", "합성. 같은 값의 다른 표기",
   [t("n1", "100000008", 120, NR, "normal", "60일=120정"), t("b1", "100000008", 121, AR, "boundary", "초과"), *CTRL])
NC("held-24-percent-to-mgg",
   doc("en", ["Products containing 1% or less of codeine are excluded from narcotics controls."], True, 2, 3),
   doc("en", ["Products containing 10 mg/g or less of codeine are excluded from narcotics controls."], True, 2, 3),
   base_of("codeine", B.CODEINE), "합성: 1% -> 10 mg/g(같은 값)", "합성. 1%=10mg/g",
   [t("n1", "100000007", 10, NR, "normal", "0.5%"), t("b1", "100000005", 10, AR, "boundary", "2%"), *CTRL])
NC("held-25-fullwidth-unit-spelling",
   doc("ja", ["ロラゼパム:合計90mgまで携帯できます。"], True, 2, 3),
   doc("ja", ["ロラゼパム:合計９０ミリグラムまで携帯できます。"], True, 2, 3),
   base_of("lorazepam", LZ), "합성: 전각 숫자 + 단위 철자(mg -> ミリグラム)", "합성. 값 동일", same("200000002", 1, 90))
NC("held-26-contact-year-link",
   doc("en", ["Etizolam: 90 mg in total may be carried in.", "Contact: narcotics-desk@example.invalid, +81-3-0000-1111.", "See also the 2025 guidance at https://example.invalid/2025/guide."], True, 2, 3),
   doc("en", ["Etizolam: 90 mg in total may be carried in.", "Contact: narcotics-desk@example.invalid, +81-3-0000-9999.", "See also the 2026 guidance at https://example.invalid/2026/guide."], True, 2, 3),
   base_of("etizolam", ET), "합성: 연락처·연도 링크만 변경", "합성. 정책 변경 없음", same("200000001", 1, 90))
NC("held-27-holiday-filesize-reword",
   doc("ja", ["クロナゼパム:合計180mgまで携帯できます。", "申請書(PDF、1.2MB)は年末年始(12月29日~1月3日)は受け付けません。"], True, 2, 3),
   doc("ja", ["クロナゼパムは、合計180mgまで携帯することができます。", "申請書(PDF、1.4MB)は年末年始(12月28日~1月4日)は受け付けません。"], True, 2, 3),
   base_of("clonazepam", CZ), "합성: 휴일·파일 크기와 같은 뜻 재문장", "합성. 값 동일", same("200000003", 2, 180))
NC("held-28-reorder-paragraphs",
   "Methylphenidate: 2160 mg in total may be carried in. Applications are accepted by post. Forms are available online. Processing takes about two weeks.",
   "Forms are available online. Processing takes about two weeks. Methylphenidate: 2160 mg in total may be carried in. Applications are accepted by post.",
   base_of("methylphenidate", MP), "합성: 문단 순서만 변경", "합성. 내용 동일", same("200000005", 10, 2160))

NC("held-29-thousands-separator",
   doc("en", ["Phentermine: 1125 mg in total may be carried in."], True, 2, 3),
   doc("en", ["Phentermine: 1,125 mg in total may be carried in."], True, 2, 3),
   base_of("phentermine", PH), "합성: 천 단위 구분 기호만 추가", "합성. 값 동일", same("200000004", 15, 1125))

if __name__ == "__main__":
    for old in OUT.glob("held-*.json"):
        old.unlink()
    for s_ in B.SC:
        s_["id"] = s_["id"]
        (OUT / f"{s_['id']}.json").write_text(json.dumps(s_, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    (OUT / "_list.txt").write_text("\n".join(s_["id"] for s_ in B.SC) + "\n", encoding="utf-8")
    print(len(B.SC), "scenarios")
