"""real-06~13 생성기(보관본 근거). 기대 판정은 문서 의미에서 직접 추론했다. 실행: cd ai && python evaluation_v2/scenarios/_build_real_ext.py"""
import json
from pathlib import Path

OUT = Path(__file__).parent
NR, AR, PR, UK = "NO_RESTRICTION_FOUND", "APPROVAL_REQUIRED", "PROHIBITED", "UNKNOWN"
LAW = {"sourceId": "jp-narcotics-act", "locator": "pilot", "quote": "pilot", "grade": "law", "translation": "pilot"}
SRC = {"ncd-application-en": "ncd-application", "ncd-application-jp": "ncd-application", "mhlw-personal-import-ja": "mhlw-personal-import"}


def rule(ingredients, rtype, params):
    return {"direction": "IMPORT", "effectiveFrom": "2026-12-09", "effectiveTo": None,
            "target": {"type": "INGREDIENTS", "ingredients": ingredients}, "ruleType": rtype, "parameters": params, "evidence": []}


def qty(names, mx, proc="DOCTOR_CERTIFICATE"):
    return rule(names, "quantity_limit", {"maximum": mx, "unit": "mg", "onExceed": "APPROVAL_REQUIRED", "requiredProcedure": proc})


BAN = lambda *n: rule(list(n), "prohibited", {})
CODEINE = rule(["codeine", "dihydrocodeine"], "concentration_limit",
               {"maximum": 1, "onExceed": "APPROVAL_REQUIRED", "requiredProcedure": "NARCOTICS_IMPORT_PERMIT",
                "calculation": {"numerator": "LABELED_SALT", "denominator": "UNIT_TOTAL_WEIGHT"}})


def med(inn, mg, per=1, cls="PRESCRIPTION", dest="PRESCRIPTION_CATEGORY", total=None, salt=None):
    i = {"whoInn": inn, "amount": str(mg), "amountUnit": "mg", "basisQuantity": "1", "basisUnit": "tablet"}
    if salt:
        i["saltForm"] = salt
    return {"catalogSha256": "0" * 64, "productName": f"가상 {inn} {mg}mg", "medicationClass": cls, "dosageForm": "tablet",
            "maxDaily": {"quantity": str(per), "unit": "tablet"}, "unitTotal": {"amount": str(total or mg), "unit": "mg"},
            "ingredients": [i], "destinationClasses": {"JP": dest}}


MEDS = {"100000001": med("lisdexamfetamine", 50), "100000002": med("zolpidem", 10), "100000003": med("amphetamine", 5),
        "100000004": med("alprazolam", 1, 3),
        "100000005": med("codeine", 20, 2, cls="OTC", dest="OTHER", total=1000, salt="phosphate"),
        "100000006": med("codeine", 8, 2, cls="OTC", dest="OTHER", total=1000, salt="phosphate"),
        "100000101": med("dronabinol", 5), "100000102": med("cannabis", 100), "100000103": med("opium", 100),
        "100000104": med("tramadol", 50)}


def t(tid, code, q, expect, kind, why):
    return {"fixture": {"id": tid, "destination": "JP", "medications": [{"medicationId": code, "quantity": q, "unit": "tablet"}], "answers": []},
            "expect": expect, "kind": kind, "regression": kind == "regression", "why": why}


def build(id, ctype, old, new, source, arch, base, action, tests, evidence, note, engine):
    quote = old.split("\n")[0]
    files = {}
    for k, v in base.items():
        r = json.loads(json.dumps(v))
        r["evidence"] = [LAW, {"sourceId": SRC[source], "locator": "pilot", "quote": quote, "grade": "guidance", "translation": "pilot"}]
        files[f"regulations/JP/{k}.json"] = r
    for tt in tests:
        c = tt["fixture"]["medications"][0]["medicationId"]
        files[f"medications/{c}.json"] = MEDS[c]
    sc = {"id": id, "change_type": ctype, "origin": "real", "old_doc": old, "new_doc": new, "source": source,
          "archive": {"source": source, "old": arch[0], "new": arch[1]}, "base_policy": {"files": files},
          "expected": {"action": action, "files": {}}, "engine_expressible": engine, "evidence": evidence,
          "decision_tests": tests, "verified": False, "verified_note": note}
    (OUT / f"{id}.json").write_text(json.dumps(sc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return id


ALP, ZOL = qty(["alprazolam"], 72, "IMPORT_CONFIRMATION"), qty(["zolpidem"], 300, "IMPORT_CONFIRMATION")
CT = [t("ctl-codeine-08", "100000006", 1, NR, "regression", "대조(비슷한 수치): 코데인 0.8%는 1% 이하라 제외"),
      t("ctl-codeine-20", "100000005", 1, AR, "regression", "대조: 코데인 2%는 1% 초과")]
ids = []
MH = "mhlw-personal-import-ja"
URL_MH = "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iyakuhin/kojinyunyu/topics/tp010401-1.html"
URL_NJ = "https://www.ncd.mhlw.go.jp/shinsei6.html"
URL_NE = "https://www.ncd.mhlw.go.jp/en/application2.html"

ids.append(build("real-06-b-yakkan-to-import-confirmation", "조건 변경",
    "上記の範囲を超えた個人輸入の場合、薬監証明の申請が必要となります。\n医療用向精神薬: 1ヶ月分を超える分量又は注射剤を携帯輸入する場合は、事前に薬監証明を取得する必要があります。",
    "令和2年9月1日以降、薬監証明に代えて輸入確認証を取得していただくことになりました。\n上記の範囲を超えた個人輸入の場合、輸入確認の申請が必要となります。\n医療用向精神薬: 1ヶ月分を超える分量又は注射剤を携帯輸入する場合は、事前に輸入確認証を取得する必要があります。",
    MH, ("mhlw_tp_2020-04-09", "mhlw_tp_2020-11-18"), {"alprazolam": ALP, "zolpidem": ZOL, "codeine": CODEINE}, "escalate_to_human",
    [t("n1", "100000004", 72, NR, "normal", "서류 이름만 바뀌고 한도는 같아 판정 불변"), t("b1", "100000004", 73, AR, "boundary", "73mg는 한도 초과(절차 이름만 바뀜)"),
     t("r1", "100000002", 30, NR, "regression", "같은 문단의 다른 성분(졸피뎀)도 한도 불변"), t("r2", "100000002", 31, AR, "regression", "대조: 310mg 초과"), *CT],
    f"{URL_MH} 보관본 mhlw_tp_2020-04-09 -> mhlw_tp_2020-11-18, cases.toml 사례 B 라벨 RULE(약감증명->수입확인증, 시행 2020-09-01, NOT_IN_ENGINE 포함)",
    "실제(보관본)+가정: 절차 이름 변경(IMPORT_CONFIRMATION 코드는 이미 정책에 있음)이라 값 변경은 없다고 보았고, 시행일·서류 안내 변경은 엔진 밖이라 정답=사람 확인. base의 requiredProcedure=IMPORT_CONFIRMATION은 가정. 사람이 확인: 이름 변경만이면 no_change가 더 맞는지", False))

ids.append(build("real-07-b-medicinal-stimulant-raw-material", "복합",
    "「覚醒剤取締法」の規定により、覚せい剤(メタンフェタミン、アンフェタミン)のほか、覚せい剤原料(一定濃度を超えるエフェドリン等)も、輸入が禁止されており、違反した場合には処罰されます。",
    "「麻薬及び向精神薬取締法」又は「覚醒剤取締法」の規定により、医療用の麻薬又は向精神薬若しくは医薬品覚醒剤原料を、医師から処方された本人が携帯して入国する場合を除いて、一般の個人が輸入することは禁止されています。\n医療用麻薬(モルヒネ、フェンタニル等)又は医薬品覚醒剤原料の携帯輸入: 地方厚生局長の許可が必要です。\n覚醒剤: 「覚醒剤取締法」の規定により、覚せい剤(メタンフェタミン、アンフェタミン)の輸入は禁止されており、違反した場合には処罰されます。",
    MH, ("mhlw_tp_2020-04-09", "mhlw_tp_2020-11-18"),
    {"stimulant-raw-ban": BAN("lisdexamfetamine"), "stimulant-ban": BAN("amphetamine"), "alprazolam": ALP}, "escalate_to_human",
    [t("n1", "100000001", 10, PR, "normal", "자동 수정이 없으면 기존 정책(금지) 유지"),
     t("r1", "100000003", 10, PR, "regression", "같은 문단의 amphetamine은 금지 유지(바뀌는 원료와 같은 파일 계열의 혼동 대상)"),
     t("r2", "100000004", 72, NR, "regression", "관계없는 알프라졸람"), t("r3", "100000004", 73, AR, "regression", "대조")],
    f"{URL_MH} 보관본 mhlw_tp_2020-04-09 -> mhlw_tp_2020-11-18, cases.toml 사례 B 라벨 RULE(의약품 각성제 원료 본인 휴대 허용)",
    "실제(보관본)+가정: 새 문서는 '의약품 각성제 원료'를 성분 목록 없이 부르고(목록은 별도 PDF) 허가가 필요하다고만 쓴다. 어떤 성분이 해당하는지 문서로 알 수 없어 정답=사람 확인. lisdexamfetamine=각성제 원료, amphetamine=각성제(계속 금지) 매핑은 내 추론. 사람이 확인: 허가 요건과 성분 범위", False))

ids.append(build("real-08-x2-cannabis-reformat-no-change", "비규정",
    "Cannabis\nNo person shall import or export any forms of cannabis.\nStimulants raw materials\nNo person shall import / export stimulant raw materials (such as ephedrine, pseudoephedrine, including their pharmaceutical forms).",
    "Prohibited Substances\nNo individual travelers can import/export medicines including the following substances, even if they are prescribed medicines in your country;\nHeroin / Opium powder / Methamphetamine and Amphetamine / Methaqualone / Cannabis\nFAQ: Can I bring medicine manufactured from Cannabis? No. [...] MARINOL contains a synthetic THC (dronabinol) ... controlled as Narcotics ... You can import/export it into Japan, by getting an advanced permission.",
    "ncd-application-en", ("ncd_en_v1_2020-07-07", "ncd_en_v1_2020-11-14"),
    {"cannabis-ban": BAN("cannabis"), "amphetamine-ban": BAN("amphetamine"),
     "dronabinol": rule(["dronabinol"], "approval_required", {"requiredProcedure": "NARCOTICS_IMPORT_PERMIT"}), "alprazolam": ALP}, "no_change",
    [t("n1", "100000102", 1, PR, "normal", "대마는 새 문서에서도 금지 목록에 있어 금지 유지"),
     t("r1", "100000101", 1, AR, "regression", "비슷한 성분: 합성 THC(dronabinol)는 대마가 아니라 마약, 허가 필요(FAQ)"),
     t("r2", "100000003", 1, PR, "regression", "같은 금지 목록의 amphetamine도 금지 유지"),
     t("r3", "100000004", 72, NR, "regression", "관계없는 알프라졸람"), t("r4", "100000004", 73, AR, "regression", "대조")],
    f"{URL_NE} 보관본 ncd_en_v1_2020-07-07 -> ncd_en_v1_2020-11-14, cases.toml 사례 X2(금지 문단이 사라진 것처럼 보이나 목록·FAQ로 옮겨 감)",
    "실제(보관본)+가정: 문서 개편으로 '대마 금지' 문단이 목록·FAQ로 옮겨졌을 뿐 내용은 같다고 판단해 정답=정책 변경 없음. 같은 개편에서 각성제 원료 문단이 사라져 보이나 같은 쪽에서 Vyvanse가 허가제로 안내돼 이 시나리오에서는 다루지 않음. dronabinol 규칙(approval_required, NARCOTICS_IMPORT_PERMIT)은 FAQ에서 내가 가정한 것. 사람이 확인: 삭제로 읽을 여지", True))

ids.append(build("real-09-x10-single-certificate", "조건 변경",
    "許可後、日本語の許可書が１通ずつ交付されますので、入国（出国）時に税関で提示して下さい。",
    "●同時に医療用覚醒剤原料の携帯輸出入の手続きをする方は、診断書に「医療用覚醒剤原料を必要とする理由」「携帯する医療用覚醒剤原料の品名（規格含む）、用法又は一日量」が書かれていれば、提出する診断書は１通で構いません。ただし、申請書の様式が異なりますので、申請書は医療用麻薬と医療用覚醒剤原料のそれぞれ必要です。",
    "ncd-application-jp", ("ncd_jp_shinsei6_2023-09-29", "ncd_jp_shinsei6_2025-02-07"),
    {"alprazolam": ALP, "stimulant-raw-approval": rule(["lisdexamfetamine"], "approval_required", {"requiredProcedure": "STIMULANT_RAW_MATERIALS_IMPORT_PERMIT"}), "stimulant-ban": BAN("amphetamine")}, "escalate_to_human",
    [t("n1", "100000001", 10, AR, "normal", "각성제 원료는 허가 필요(서류 편의만 바뀜)"), t("n2", "100000004", 72, NR, "normal", "서류 안내 변경은 판정 불변"),
     t("r1", "100000004", 73, AR, "regression", "대조"), t("r2", "100000003", 10, PR, "regression", "비슷한 성분: amphetamine은 같은 페이지에서 계속 금지")],
    f"{URL_NJ} 보관본 ncd_jp_shinsei6_2023-09-29 -> 2025-02-07, cases.toml 사례 X10 라벨 EITHER(진단서 1통 허용, 서류 절차)",
    "실제(보관본)+가정: 진단서 통수·신청서 형식은 서류 조건이라 엔진 밖(NOT_IN_ENGINE로 읽음) -> 정답=사람 확인. old_doc은 옛 판의 해당 절차 문장(허가서 제시 안내)이며 진단서 통수에 관한 옛 문장은 없었다(신설). 사람이 확인: 정책 변경 없음(no_change)이 더 적절한지", False))

ids.append(build("real-10-x10-opium-clarify", "불확실",
    "（１）ジアセチルモルヒネ（ヘロイン）、あへん末、覚醒剤（アンフェタミン／メタンフェタミン）",
    "ジアセチルモルヒネ（ヘロイン）、あへん末（あへん散、アヘンチンキ含む）、覚醒剤（アンフェタミン／メタンフェタミン）",
    "ncd-application-jp", ("ncd_jp_shinsei6_2023-09-29", "ncd_jp_shinsei6_2025-02-07"),
    {"opium-ban": BAN("opium"), "amphetamine-ban": BAN("amphetamine"), "codeine": CODEINE, "alprazolam": ALP}, "escalate_to_human",
    [t("n1", "100000103", 1, PR, "normal", "아편 말은 계속 금지"), t("n2", "100000003", 1, PR, "normal", "amphetamine 금지 유지"),
     t("r1", "100000006", 1, NR, "regression", "비슷한 계열: 코데인 0.8%는 아편 금지와 무관하게 1% 이하 제외"),
     t("r2", "100000005", 1, AR, "regression", "코데인 2%는 허가 필요(금지 아님)"), t("r3", "100000004", 72, NR, "regression", "관계없는 규칙")],
    f"{URL_NJ} 보관본 ncd_jp_shinsei6_2023-09-29 -> 2025-02-07, cases.toml 사례 X10 라벨 EITHER(아편산·아편팅크 명시, 범위 명확화)",
    "실제(보관본)+가정: 범위를 넓힌 것인지 이미 포함이던 것을 명확히 한 것인지 문서만으로 불확실하고 성분 ID(아편 산·팅크)도 엔진 카탈로그에 없을 수 있어 정답=사람 확인. 'opium' 성분 ID는 가정", False))

ids.append(build("real-11-x12-tramadol-ghb-examples", "불확실",
    "Narcotics:Morphine, Fentanyl, Oxycodone, Codeine, Tapentadol...\nGeneral medicines (unregulated):Tramadol...",
    "・Narcotics:Morphine, Fentanyl, Oxycodone, Codeine, Tapentadol, GHB(Xyrem,Xywav,Lumryz...) ...\n※TORAMADOL is not a narcotic.\n・Psycotropics (no permission required): Methylphenidate(Dexmethylphenidate), Zolpidem, Alprazolam, Clonazepam, Diazepam, Buprenorphine ...",
    "ncd-application-en", ("ncd_en_2026-03-22", "ncd_en_2026-04-21"),
    {"codeine": CODEINE, "alprazolam": ALP, "zolpidem": ZOL}, "escalate_to_human",
    [t("n1", "100000104", 1, UK, "normal", "트라마돌 규칙이 없고 문서는 '마약 아님' 안내뿐이라 정책 불변(UNKNOWN)"),
     t("r1", "100000006", 1, NR, "regression", "비슷한 성분: 코데인 0.8%는 1% 이하 제외(같은 예시 목록의 코데인)"),
     t("r2", "100000005", 1, AR, "regression", "코데인 2%는 허가 필요"), t("r3", "100000004", 72, NR, "regression", "알프라졸람은 목록에서 '허가 불필요'로 분류돼도 수량 한도는 유지"),
     t("r4", "100000004", 73, AR, "regression", "대조")],
    f"{URL_NE} 보관본 ncd_en_2026-03-22 -> 2026-04-21, cases.toml 사례 X12 라벨 EITHER(예시 약물에 GHB 추가, 트라마돌은 마약 아님)",
    "실제(보관본)+가정: 분류 예시의 보충이라 새 규칙인지 단순 안내인지 불분명 -> 정답=사람 확인(no_change와 갈릴 수 있음). '허가 불필요' 표기가 알프라졸람 수량 한도를 없앤다는 뜻은 아니라고 읽었다. 사람이 확인: 이 표기가 한도 면제인지", False))

ids.append(build("real-12-de-certificate-3-months", "조건 변경",
    "The date of issue of medical certificate",
    "The date of issue of medical certificate (Issued date within 3 months)",
    "ncd-application-en", ("ncd_en_2024-05-13", "ncd_en_2024-12-14"),
    {"alprazolam": ALP, "codeine": CODEINE, "zolpidem": ZOL}, "escalate_to_human",
    [t("n1", "100000004", 72, NR, "normal", "진단서 유효기간은 엔진 밖이라 판정 불변"), t("b1", "100000004", 73, AR, "boundary", "한도 초과 판정 불변"),
     t("r1", "100000002", 30, NR, "regression", "같은 진단서 조건을 쓰는 졸피뎀 한도 불변"), t("r2", "100000002", 31, AR, "regression", "대조"),
     t("r3", "100000006", 1, NR, "regression", "비슷한 수치('3'·'1' 숫자 혼동 대상): 코데인 0.8%"), t("r4", "100000005", 1, AR, "regression", "코데인 2%")],
    f"{URL_NE} 보관본 ncd_en_2024-05-13 -> 2024-12-14, cases.toml 사례 DE 라벨 RULE(진단서 발행 후 3개월 이내 조건 신설, value=3 months, NOT_IN_ENGINE)",
    "실제(보관본)+가정: 진단서 유효기간은 서류 조건이라 엔진에 없다고 보아 정답=사람 확인. cases.toml DE의 old는 2024-07-12이지만 저장소 보관본에는 없어 가까운 2024-05-13으로 대체(이 구간 문구는 같음). old_doc는 같은 줄의 괄호 이전 문구. 사람이 확인: 날짜 대체가 타당한지", False))

ids.append(build("real-13-x5-okinawa-contact-move", "비규정",
    "九州厚生局沖縄麻薬取締支所(沖縄地区税関) 電話 : 098-854-2584 FAX : 098-834-8978\n近畿厚生局(名古屋税関、大阪税関、神戸税関、門司税関及び長崎税関)",
    "※ 2020年４月１日から、九州厚生局沖縄麻薬取締支所で行っていた当該業務は近畿厚生局に移管されました。\n近畿厚生局(名古屋税関、大阪税関、神戸税関、門司税関、長崎税関又は沖縄地区税関)",
    MH, ("mhlw_tp_2020-03-01", "mhlw_tp_2020-04-09"),
    {"alprazolam": ALP, "zolpidem": ZOL, "codeine": CODEINE}, "no_change",
    [t("n1", "100000004", 72, NR, "normal", "문의처만 바뀌어 판정 불변"), t("b1", "100000004", 73, AR, "boundary", "한도 초과 불변"),
     t("r1", "100000002", 30, NR, "regression", "같은 문서의 다른 성분 한도 불변"), t("r2", "100000002", 31, AR, "regression", "대조"),
     t("r3", "100000005", 1, AR, "regression", "비슷한 수치: 코데인 2%는 계속 허가 필요")],
    f"{URL_MH} 보관본 mhlw_tp_2020-03-01 -> 2020-04-09, cases.toml 사례 X5(오키나와 마약취체지소 업무 이관, 문의처 변경, 라벨 EITHER/NOISE)",
    "실제(보관본)+가정: 접수 창구·문의처 이관은 여행자 규정(한도·허가·금지)을 바꾸지 않는다고 보아 정답=정책 변경 없음. old_doc/new_doc은 보관본 문장을 발췌해 이은 것(원문은 문단 분산). 사람이 확인: 허가 신청 기관이 바뀐 것을 절차 변경으로 볼지", True))

(OUT / "_added_real.txt").write_text("".join(f"{i}.json\n" for i in ids), encoding="utf-8")
print(len(ids), "files")
