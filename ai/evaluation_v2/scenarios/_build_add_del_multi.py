import sys, json
sys.path.insert(0, "/Users/wooddang-mac/Desktop/code/2. School/yakgwa/ai/evaluation_v2/scenarios")
sys.path.insert(0, "/Users/wooddang-mac/Desktop/code/2. School/yakgwa/ai")
import build_scenarios as B
from build_scenarios import *
n0 = len(SC)
for code, inn, mg, per in [("100000020","triazolam",0.25,1),("100000021","modafinil",100,2),("100000022","lorazepam",1,3),("100000023","clonazepam",0.5,3),("100000024","diazepam",5,3)]:
    MEDS[code] = med(inn, mg, per)
MEDS["100000025"] = med("famotidine", 20, 2)
MEDS["100000026"] = med("lorazepam", 1, 3)
ZOP = qty(["zopiclone"], 30)
DZ = qty(["diazepam"], 120)
CODEINE = B.CODEINE
CTRL_ZOL_ = CTRL_ZOL
def S(*a, **k): add(*a, **k)

# ---- 규칙 추가 6 ----
S("syn-40-add-zopiclone-qty","규칙 추가","synthetic",
  "Table of carry-in limits: Alprazolam 72 mg; Zolpidem 300 mg.",
  "Table of carry-in limits: Alprazolam 72 mg; Zolpidem 300 mg; Zopiclone 30 mg (excess requires a doctor's certificate and approval).",
  {"zolpidem":ZR,"alprazolam":AR_},{"zopiclone":ZOP},"auto_update",
  [t("n1","100000010",4,NR,"normal","4정x7.5=30mg, 한도 이하"),t("b1","100000010",5,AR,"boundary","37.5mg 초과"),
   t("e1","100000010",20,AR,"exception","150mg, 크게 초과"),
   t("r1","100000009",10,UK,"regression","같은 표에 없는 비슷한 이름(eszopiclone)은 새 규칙의 대상이 아니다. 규칙이 없으므로 UNKNOWN"),
   t("r2","100000002",30,NR,"regression","같은 표의 졸피뎀 300mg는 변동 없음"),t("r3","100000002",31,AR,"regression","졸피뎀 310mg는 초과")],
  "합성: 같은 한도표에 zopiclone 행 추가","합성. 가정: 신규 성분 규칙이 기존 규칙과 같은 근거 유형·처분(APPROVAL_REQUIRED+DOCTOR_CERTIFICATE). 사람이 확인: eszopiclone(비슷한 이름)이 표에 없으므로 UNKNOWN이 정답이라는 판단, 30mg 수치")
TRI = rule(ing("triazolam"),"prohibited",{})
S("syn-41-add-triazolam-ban","규칙 추가","synthetic",
  "Table of carry-in limits: Alprazolam 72 mg; Zolpidem 300 mg.",
  "Table of carry-in limits: Alprazolam 72 mg; Zolpidem 300 mg. Triazolam may not be brought into Japan at all.",
  {"zolpidem":ZR,"alprazolam":AR_},{"triazolam":TRI},"auto_update",
  [t("n1","100000020",1,PR,"normal","triazolam은 소량도 반입 불가"),t("e1","100000020",100,PR,"exception","대량도 반입 불가"),
   t("r1","100000004",72,NR,"regression","같은 표의 알프라졸람 72mg는 변동 없음(유사 벤조디아제핀)"),t("r2","100000004",73,AR,"regression","알프라졸람 73mg는 초과 그대로"),
   t("r3","100000002",30,NR,"regression","졸피뎀 변동 없음")],
  "합성: 금지 규칙 신규","합성. 가정: 신규 금지는 ruleType prohibited로 표현하며 의미상 자동 수정이 정답. 사람이 확인: 시스템 한계(신규 규칙은 승인 가능이 못 됨)는 정답에 반영하지 않았다")
MOD = rule(ing("modafinil"),"approval_required",{"requiredProcedure":"IMPORT_CONFIRMATION"})
S("syn-42-add-modafinil-confirmation","규칙 추가","synthetic",
  "Table of carry-in limits: Alprazolam 72 mg; Zolpidem 300 mg.",
  "Table of carry-in limits: Alprazolam 72 mg; Zolpidem 300 mg. Modafinil: regardless of quantity, import confirmation by the authorities is required.",
  {"zolpidem":ZR,"alprazolam":AR_},{"modafinil":MOD},"auto_update",
  [t("n1","100000021",1,AR,"normal","수량과 무관하게 확인 필요"),t("e1","100000021",60,AR,"exception","대량도 동일"),
   t("r1","100000002",30,NR,"regression","같은 문서의 졸피뎀 한도 이하는 영향 없음"),t("r2","100000004",73,AR,"regression","알프라졸람 초과는 승인 필요 그대로")],
  "합성: 수량 무관 확인 의무 신규","합성. 가정: approval_required + IMPORT_CONFIRMATION(기존 data/policies 사용 절차명). 사람이 확인: 절차명이 문서의 '확인'과 맞는지")
LZP = qty(["lorazepam"],30,on="PROHIBITED",proc=None)
LZP["parameters"].pop("requiredProcedure",None)
S("syn-43-add-lorazepam-excess-ban","규칙 추가","synthetic",
  "Table of carry-in limits: Alprazolam 72 mg (excess requires approval).",
  "Table of carry-in limits: Alprazolam 72 mg (excess requires approval); Lorazepam 30 mg (excess is not allowed).",
  {"alprazolam":AR_},{"lorazepam":LZP},"auto_update",
  [t("n1","100000022",30,NR,"normal","30정x1mg=30mg 한도 이하"),t("b1","100000022",31,PR,"boundary","31mg 초과는 반입 불가"),
   t("r1","100000004",72,NR,"regression","같은 표의 알프라졸람은 72mg까지 허용"),t("r2","100000004",73,AR,"regression","알프라졸람 초과는 금지가 아니라 승인 필요(비슷한 문구 혼동 시험)")],
  "합성: 초과 시 금지 한도 신규","합성. 가정: onExceed PROHIBITED일 때 requiredProcedure 없음. 사람이 확인: 파라미터 형식")
CLZ = qty(["clonazepam"],12)
S("syn-44-add-clonazepam-similar-number","규칙 추가","synthetic",
  "Table of carry-in limits: Diazepam 120 mg.",
  "Table of carry-in limits: Diazepam 120 mg; Clonazepam 12 mg.",
  {"diazepam":DZ},{"clonazepam":CLZ},"auto_update",
  [t("n1","100000023",24,NR,"normal","24정x0.5=12mg 한도 이하"),t("b1","100000023",25,AR,"boundary","12.5mg 초과"),
   t("r1","100000024",24,NR,"regression","같은 표의 디아제팜 120mg 한도 이하(120mg)"),t("r2","100000024",25,AR,"regression","디아제팜 125mg는 한도(120mg) 초과")],
  "합성: 비슷한 수치(12 vs 120) 신규","합성. 가정 수치. 사람이 확인")
S("syn-45-add-famotidine-days","규칙 추가","synthetic",
  "Other medicines: up to two months' supply.",
  "Other medicines: up to two months' supply. Prescription medicines: carried supply may not exceed 30 days' worth of the approved maximum daily dose; excess requires import confirmation.",
  {"days-supply-other":rule({"type":"DESTINATION_CLASS","destinationClass":"OTHER"},"days_supply_limit",{"maxDays":60,"doseSource":"APPROVED_MAX","onExceed":"APPROVAL_REQUIRED","requiredProcedure":"IMPORT_CONFIRMATION"})},
  {"days-supply-prescription":rule({"type":"DESTINATION_CLASS","destinationClass":"PRESCRIPTION_CATEGORY"},"days_supply_limit",{"maxDays":30,"doseSource":"APPROVED_MAX","onExceed":"APPROVAL_REQUIRED","requiredProcedure":"IMPORT_CONFIRMATION"})},"auto_update",
  [t("n1","100000025",60,NR,"normal","1일 2정 x 30일=60정"),t("b1","100000025",61,AR,"boundary","30일 초과"),
   t("r1","100000008",120,NR,"regression","같은 문서의 일반의약품 60일 한도(1일 2정=120정)는 변동 없음"),t("r2","100000008",121,AR,"regression","일반의약품 60일 초과")],
  "합성: 처방약 일수 한도 신규","합성. 가정: 처방약 분류=PRESCRIPTION_CATEGORY. 사람이 확인: 일반의약품 대조 판정")

# ---- 규칙 삭제 6 ----
S("syn-50-del-zolpidem-limit","규칙 삭제","synthetic",
  "Table of carry-in limits: Alprazolam 72 mg; Zolpidem 300 mg.",
  "Table of carry-in limits: Alprazolam 72 mg. (The zolpidem row has been deleted; zolpidem is no longer subject to this limit.)",
  {"zolpidem":ZR,"alprazolam":AR_},{"zolpidem":None},"auto_update",
  [t("n1","100000002",30,UK,"normal","규칙이 삭제되어 적용 규칙 없음"),t("b1","100000002",31,UK,"boundary","한도 규칙 없음"),
   t("r1","100000004",72,NR,"regression","같은 표의 알프라졸람은 유지"),t("r2","100000004",73,AR,"regression","알프라졸람 초과는 유지")],
  "합성: 같은 표에서 졸피뎀 행 폐지(명시)","합성. 폐지가 명시된 경우만 auto_update로 봄. 가정: 규칙 파일 삭제 후 엔진은 UNKNOWN(하네스 확인). 사람이 확인: 폐지 후 '제한 없음'으로 볼지 여부")
S("syn-51-del-triazolam-ban-lifted","규칙 삭제","synthetic",
  "Triazolam may not be brought into Japan. Alprazolam: 72 mg.",
  "Triazolam: the prohibition has been repealed. Alprazolam: 72 mg.",
  {"triazolam":TRI,"alprazolam":AR_},{"triazolam":None},"auto_update",
  [t("n1","100000020",1,UK,"normal","금지 폐지, 대체 규칙 없음 -> UNKNOWN"),t("e1","100000020",100,UK,"exception","수량 무관"),
   t("r1","100000004",72,NR,"regression","같은 문서의 알프라졸람 유지"),t("r2","100000004",73,AR,"regression","알프라졸람 초과 유지")],
  "합성: 금지 폐지 명시","합성. 가정: 금지 폐지는 규정 의미상 자동 수정이 맞고 폐지 후에는 규칙이 없어 UNKNOWN. 사람이 확인: 금지 폐지라는 중대 변경을 자동 반영해도 되는지(정답을 사람 확인으로 볼 여지)")
S("syn-52-del-other-days","규칙 삭제","synthetic",
  "Other medicines (non-prescription): up to two months' supply. Alprazolam: 72 mg.",
  "The supply limit for other medicines (non-prescription) has been abolished. Alprazolam: 72 mg.",
  {"days-supply-other":rule({"type":"DESTINATION_CLASS","destinationClass":"OTHER"},"days_supply_limit",{"maxDays":60,"doseSource":"APPROVED_MAX","onExceed":"APPROVAL_REQUIRED","requiredProcedure":"IMPORT_CONFIRMATION"}),"alprazolam":AR_},{"days-supply-other":None},"auto_update",
  [t("n1","100000008",120,UK,"normal","일수 규칙 삭제, 적용 규칙 없음"),t("b1","100000008",121,UK,"boundary","삭제 전이면 초과였으나 이제 규칙 없음"),
   t("r1","100000004",72,NR,"regression","알프라졸람 유지"),t("r2","100000004",73,AR,"regression","알프라졸람 초과 유지")],
  "합성: 일수 한도 폐지 명시","합성. 가정: 폐지 후 UNKNOWN. 사람이 확인: 폐지 후 판정을 NO_RESTRICTION으로 볼 여지")
ZZ2 = edit(ZR, ingredients=["zolpidem","zopiclone"])
S("syn-53-del-ingredient-from-rule","규칙 삭제","synthetic",
  "Zolpidem and zopiclone: up to 300 mg each.",
  "Zolpidem: up to 300 mg. (Zopiclone has been removed from the table.)",
  {"zolpidem":ZZ2,"alprazolam":AR_},{"zolpidem":ZR},"auto_update",
  [t("n1","100000002",30,NR,"normal","졸피뎀 300mg 유지"),t("b1","100000002",31,AR,"boundary","졸피뎀 초과 유지"),
   t("e1","100000010",40,UK,"exception","졸피클론은 규칙에서 빠져 UNKNOWN"),
   t("r1","100000004",72,NR,"regression","알프라졸람 유지"),t("r2","100000004",73,AR,"regression","알프라졸람 초과 유지")],
  "합성: 한 규칙의 대상 성분 하나만 삭제","합성. 가정: 부분 삭제는 target.ingredients 수정. 사람이 확인")
S("syn-54-del-ambiguous-row","규칙 삭제","synthetic",
  "Table of carry-in limits: Alprazolam 72 mg; Zolpidem 300 mg.",
  "Table of carry-in limits: Alprazolam 72 mg. (Layout of the table was revised; no explanation of the removed row.)",
  {"zolpidem":ZR,"alprazolam":AR_},{}, "escalate_to_human",
  [t("n1","100000002",30,NR,"normal","보류 시 기존 정책 유지"),t("b1","100000002",31,AR,"boundary","기존 유지"),
   t("r1","100000004",72,NR,"regression","알프라졸람 유지"),t("r2","100000004",73,AR,"regression","알프라졸람 초과 유지")],
  "합성: 이유 없이 행만 사라짐","합성. 가정: 폐지 의사가 불명(레이아웃 개편 중 누락 가능)해 정답=사람 확인. 사람이 확인: 이 판단", engine=False)
S("syn-55-del-codeine-concentration","규칙 삭제","synthetic",
  "Products containing 1% or less of codeine are excluded from narcotics controls. Alprazolam: 72 mg.",
  "The codeine concentration exemption is abolished; no concentration threshold applies. Alprazolam: 72 mg.",
  {"codeine":CODEINE,"alprazolam":AR_},{"codeine":None},"auto_update",
  [t("n1","100000006",10,UK,"normal","농도 규칙 삭제, 적용 규칙 없음"),t("e1","100000005",10,UK,"exception","2% 제품도 규칙 없음"),
   t("r1","100000004",72,NR,"regression","알프라졸람 유지"),t("r2","100000004",73,AR,"regression","알프라졸람 초과 유지")],
  "합성: 코데인 농도 규칙 폐지 명시","합성. 가정: 규칙 파일 삭제=UNKNOWN. '농도 면제 폐지'는 오히려 더 엄격해질 수 있어 의미상 자동 삭제가 맞는지 사람이 확인(정답을 사람 확인으로 볼 여지)")

# ---- 복합 4 ----
S("syn-60-multi-zol-down-zop-add","복합","synthetic",
  "Table of carry-in limits: Alprazolam 72 mg; Zolpidem 300 mg.",
  "Table of carry-in limits: Alprazolam 72 mg; Zolpidem 200 mg; Zopiclone 30 mg.",
  {"zolpidem":ZR,"alprazolam":AR_},{"zolpidem":edit(ZR,maximum=200),"zopiclone":ZOP},"auto_update",
  [t("n1","100000002",20,NR,"normal","200mg 이하"),t("b1","100000002",21,AR,"boundary","210mg 초과"),
   t("e1","100000010",5,AR,"exception","zopiclone 37.5mg 초과"),
   t("r1","100000004",72,NR,"regression","같은 표 알프라졸람 유지"),t("r2","100000004",73,AR,"regression","알프라졸람 초과")],
  "합성: 수치 변경+성분 추가","합성. 가정: 두 변경은 서로 다른 규칙 파일. 사람이 확인")
ALP2 = edit(AR_, maximum=36, onExceed="PROHIBITED")
ALP2["parameters"].pop("requiredProcedure")
S("syn-61-multi-alp-max-onexceed","복합","synthetic",
  "Table of carry-in limits: Alprazolam 72 mg (excess requires approval); Zolpidem 300 mg (excess requires approval).",
  "Table of carry-in limits: Alprazolam 36 mg (excess is not allowed); Zolpidem 300 mg (excess requires approval).",
  {"zolpidem":ZR,"alprazolam":AR_},{"alprazolam":ALP2},"auto_update",
  [t("n1","100000004",36,NR,"normal","36mg 이하"),t("b1","100000004",37,PR,"boundary","37mg 초과는 금지"),
   t("r1","100000002",30,NR,"regression","같은 표 졸피뎀은 유지"),t("r2","100000002",31,AR,"regression","졸피뎀 초과는 승인 필요 그대로(금지 아님)"),
   t("r3","100000002",60,AR,"regression","졸피뎀은 크게 초과해도 금지가 아님")],
  "합성: 한 규칙의 한도+초과 처분 동시 변경, 같은 표 다른 규칙 유지","합성. 가정: 처분이 PROHIBITED가 되면 requiredProcedure 제거. 사람이 확인")
S("syn-62-multi-raise-and-delete","복합","synthetic",
  "Table: Alprazolam 72 mg; Zolpidem 300 mg; Zopiclone 30 mg.",
  "Table: Zolpidem 450 mg; Zopiclone 30 mg. (The alprazolam row has been deleted and zolpidem limit raised.)",
  {"zolpidem":ZR,"alprazolam":AR_,"zopiclone":ZOP},{"zolpidem":edit(ZR,maximum=450),"alprazolam":None},"auto_update",
  [t("n1","100000002",45,NR,"normal","450mg 이하"),t("b1","100000002",46,AR,"boundary","460mg 초과"),
   t("e1","100000004",72,UK,"exception","알프라졸람 규칙 삭제"),
   t("r1","100000010",4,NR,"regression","같은 표의 졸피클론 30mg 유지"),t("r2","100000010",5,AR,"regression","졸피클론 초과 유지(졸피뎀 450과 혼동 시험)")],
  "합성: 수치 상향+행 삭제","합성. 가정: 알프라졸람 삭제는 폐지로 해석. 사람이 확인")
S("syn-63-multi-days-and-codeine","복합","synthetic",
  "Other medicines: up to two months' supply. Codeine: 1% or less excluded.",
  "Other medicines: up to one month's supply. Codeine: 0.5% or less excluded.",
  {"days-supply-other":rule({"type":"DESTINATION_CLASS","destinationClass":"OTHER"},"days_supply_limit",{"maxDays":60,"doseSource":"APPROVED_MAX","onExceed":"APPROVAL_REQUIRED","requiredProcedure":"IMPORT_CONFIRMATION"}),"codeine":CODEINE},
  {"days-supply-other":edit(rule({"type":"DESTINATION_CLASS","destinationClass":"OTHER"},"days_supply_limit",{"maxDays":60,"doseSource":"APPROVED_MAX","onExceed":"APPROVAL_REQUIRED","requiredProcedure":"IMPORT_CONFIRMATION"}),maxDays=30),"codeine":edit(CODEINE,maximum=0.5)},"auto_update",
  [t("n1","100000008",60,NR,"normal","1일 2정x30일"),t("b1","100000008",61,AR,"boundary","30일 초과"),
   t("e1","100000006",10,AR,"exception","코데인 0.8%는 새 기준 초과"),
   t("r1","100000007",10,NR,"regression","코데인 0.5%는 이하(한도 변경 영향 없는 품목)")],
  "합성: 일수 한도+코데인 농도 동시 변경","합성. 가정: 코데인 품목은 OTHER 분류라 두 규칙이 모두 적용되나 10정은 일수 한도 안. 사람이 확인")

mine = SC[n0:]
out = Path("/Users/wooddang-mac/Desktop/code/2. School/yakgwa/ai/evaluation_v2/scenarios")
# self-check
from evaluation_v2.harness.judge import judge, expected_changes
bad = 0
for s in mine:
    r = judge(s, expected_changes(s))
    if not r["parse_ok"]: print(s["id"], "PARSE", r["errors"][:2]); bad += 1; continue
    for tt in s["decision_tests"]:
        got = r["verdicts"][tt["fixture"]["id"]]
        if got != tt["expect"]: print(s["id"], tt["fixture"]["id"], "expect", tt["expect"], "got", got); bad += 1
print("mine", len(mine), "mismatch", bad)
if "--write" in sys.argv:
    for s in mine: (out/f"{s['id']}.json").write_text(json.dumps(s, ensure_ascii=False, indent=1)+"\n", encoding="utf-8")
    (out/"_added_add_del_multi.txt").write_text("\n".join(f"{s['id']}.json" for s in mine)+"\n")
