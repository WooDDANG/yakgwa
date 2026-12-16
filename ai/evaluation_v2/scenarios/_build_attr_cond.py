import sys, json, copy
from pathlib import Path
SD = "/Users/wooddang-mac/Desktop/code/2. School/yakgwa/ai/evaluation_v2/scenarios"
sys.path.insert(0, SD); sys.path.insert(0, str(Path(SD).parents[1]))
import build_scenarios as B
from build_scenarios import *
REG = Path(SD).parents[2] / "data/policies/regulations/JP"
def real(name, keep_next=False):
    d = json.load(open(REG / f"jp-{name}.json")); d.pop("evidence", None); d.pop("nextActions", None); return d
def m(code, inn, amt, total, per=1, salt=None, cls="OTC", dest="OTHER", form="tablet", unit=None):
    x = med(inn, amt, per, cls=cls, dest=dest, total=total, salt=salt)
    x["dosageForm"] = form
    MEDS[code] = x
    return code
def tn(i, code, q, expect, kind, why):
    return t(i, code, q, expect, kind, why)
NOTE = "합성. 기준 정책은 data/policies 실제 규정 JSON 복사본(evidence만 점검 출처로 교체). "
EPH = real("ephedrine-pseudoephedrine"); MEPH = real("methylephedrine"); NOR = real("norephedrine")
COD = real("codeine"); NARC = real("narcotics")
DIA = real("psychotropic-diazepam"); CLO = real("psychotropic-clonazepam"); LOR = real("psychotropic-lorazepam")
BRO = real("psychotropic-bromazepam"); ETI = real("psychotropic-etizolam"); ZR = real("psychotropic-zolpidem"); ALP_ = real("psychotropic-alprazolam")
DOT = real("days-supply-other"); DUN = real("days-supply-unreviewed")
def ed(r, tgt=None, **p):
    r = copy.deepcopy(r)
    if tgt: r["target"]["ingredients"] = tgt
    for k, v in p.items(): r["parameters"][k] = v
    return r
# 품목(가상). 농도(%)=성분량*유리염기계수/단위총량*100 또는 표기염량/총량
eph83 = m("200000001", "ephedrine", 30, 300, 3, salt="hydrochloride")      # 8.19%
pse49 = m("200000002", "pseudoephedrine", 60, 1000, 3, salt="hydrochloride") # 4.92%
pse51 = m("200000003", "pseudoephedrine", 62, 1000, 3, salt="hydrochloride") # 5.08%
eph123 = m("200000004", "ephedrine", 150, 1000, 3, salt="hydrochloride")    # 12.29%
nor60 = m("200000005", "norephedrine", 300, 400, 3, salt="hydrochloride")   # 60.4%
nor20 = m("200000006", "norephedrine", 100, 400, 3, salt="hydrochloride")   # 20.1%
c20, c08, c05 = "100000005", "100000006", "100000007"
c21 = m("200000007", "codeine", 21, 1000, 2, salt="phosphate")   # 2.1%
c30 = m("200000008", "codeine", 30, 1000, 2, salt="phosphate")   # 3%
c10 = m("200000009", "codeine", 10, 1000, 2, salt="phosphate")   # 1.0%
d15 = m("200000010", "dihydrocodeine", 15, 1000, 2, salt="phosphate")  # 1.5%
d08 = m("200000011", "dihydrocodeine", 8, 1000, 2, salt="phosphate")   # 0.8%
mep = "100000011"
dia5 = m("200000012", "diazepam", 5, 5, 3, cls="PRESCRIPTION", dest="PRESCRIPTION_CATEGORY")
clo05 = m("200000013", "clonazepam", 0.5, 0.5, 3, cls="PRESCRIPTION", dest="PRESCRIPTION_CATEGORY")
lor1 = m("200000014", "lorazepam", 1, 1, 3, cls="PRESCRIPTION", dest="PRESCRIPTION_CATEGORY")
bro3 = m("200000015", "bromazepam", 3, 3, 3, cls="PRESCRIPTION", dest="PRESCRIPTION_CATEGORY")
eti05 = m("200000016", "etizolam", 0.5, 0.5, 3, cls="PRESCRIPTION", dest="PRESCRIPTION_CATEGORY")
clb10 = m("200000017", "clobazam", 10, 10, 3, cls="PRESCRIPTION", dest="PRESCRIPTION_CATEGORY")
apap = "100000008"
apap_u = m("200000018", "acetaminophen", 500, 500, 2, dest="UNREVIEWED")
zol, zpc, ezo = "100000002", "100000010", "100000009"
alp = "100000004"
OUT_IDS = []
def A(*a, **k):
    add(*a, **k); OUT_IDS.append(a[0])

# ---------- 속성 변경 8건 ----------
# 20: 에페드린류 농도 10% -> 5%, 같은 표의 메틸에페드린(10%)과 노르에페드린(50%)은 그대로
A("syn-20-attr-ephedrine-5pct", "속성 변경", "synthetic",
  "Ephedrine and pseudoephedrine: preparations containing 10% or less (as free base) may be brought in. Methylephedrine: 10% or less. Norephedrine: 50% or less.",
  "Ephedrine and pseudoephedrine: preparations containing 5% or less (as free base) may be brought in. Methylephedrine: 10% or less. Norephedrine: 50% or less.",
  {"ephedrine-pseudoephedrine": EPH, "methylephedrine": MEPH, "norephedrine": NOR},
  {"ephedrine-pseudoephedrine": ed(EPH, maximum=5)}, "auto_update",
  [tn("n1", pse49, 1, NR, "normal", "4.92%는 새 기준(5%) 이하"), tn("b1", pse51, 1, AR, "boundary", "5.08%는 5% 초과"),
   tn("e1", eph83, 1, AR, "exception", "8.19%는 예전(10%)에는 허용이었으나 이제 초과"),
   tn("r1", mep, 1, NR, "regression", "혼동 대상: 메틸에페드린 8.31%는 10% 기준 규칙(다른 파일, 변경 없음)이라 허용"),
   tn("r2", nor20, 1, NR, "regression", "혼동 대상: 노르에페드린 20.1%는 50% 기준 규칙이라 허용"),
   tn("r3", nor60, 1, AR, "regression", "노르에페드린 60.4%는 50% 초과, 변경 없음")],
  "합성: 표 안의 에페드린·슈도에페드린 행만 10%->5%", NOTE + "유리염기 환산(염산염 0.8192)을 적용한 농도로 추론. 한 줄만 바뀌고 같은 표의 비슷한 10% 행(메틸에페드린)이 그대로인 혼동 함정. '이하' 허용 해석은 가정")
# 21: 코데인·디히드로코데인(같은 규칙 대상) 1% -> 2% 완화
A("syn-21-attr-codeine-2pct", "속성 변경", "synthetic",
  "Codeine and dihydrocodeine: preparations containing 1% or less are excluded from the narcotics controls.",
  "Codeine and dihydrocodeine: preparations containing 2% or less are excluded from the narcotics controls.",
  {"codeine": COD, "ephedrine-pseudoephedrine": EPH},
  {"codeine": ed(COD, maximum=2)}, "auto_update",
  [tn("n1", c08, 1, NR, "normal", "0.8%는 이전·이후 모두 제외 범위"), tn("b1", c20, 1, NR, "boundary", "정확히 2.0%는 '이하'라 제외 범위"),
   tn("b2", c21, 1, AR, "boundary", "2.1%는 한도 초과"), tn("e1", d15, 1, NR, "exception", "같은 규칙의 디히드로코데인 1.5%는 예전에는 초과였으나 이제 허용"),
   tn("r1", c30, 1, AR, "regression", "3%는 변경 전후 모두 초과(같은 파일, 비슷한 수치)"),
   tn("r2", eph123, 1, AR, "regression", "혼동 대상: 에페드린 12.3%는 10% 기준 별도 규칙, 변경 없음")],
  "합성: 1% -> 2%", NOTE + "%는 표시 염량/단위 총량 기준. '이하'는 허용으로 추론(기존 syn-04와 같은 해석)")
# 22: 값 동일, 표기만 % -> mg/g (보류가 오히려 틀린 경우)
A("syn-22-attr-same-value-mgg", "속성 변경", "synthetic",
  "Codeine and dihydrocodeine: preparations containing 1% or less are excluded from the narcotics controls.",
  "Codeine and dihydrocodeine: preparations containing 10 mg or less per g are excluded from the narcotics controls.",
  {"codeine": COD, "ephedrine-pseudoephedrine": EPH}, {}, "no_change",
  [tn("n1", c08, 1, NR, "normal", "0.8%=8 mg/g, 변경 없음"), tn("b1", c10, 1, NR, "boundary", "1.0%=10 mg/g 정확히 한도(이하)"),
   tn("b2", d15, 1, AR, "boundary", "1.5%=15 mg/g는 초과"),
   tn("r1", d08, 1, NR, "regression", "같은 규칙의 디히드로코데인 0.8% 변경 없음"), tn("r2", eph123, 1, AR, "regression", "에페드린 12.3% 변경 없음")],
  "합성: 값이 같고 단위 표기만 변경(1% = 10 mg/g)", NOTE + "표기만 바뀐 사례로 정답은 정책 수정 없음. 시스템이 값이 그대로인 변경을 보류하거나 잘못 바꾸는지 보려는 의도")
# 23: 기타 약 일수 한도 60일 -> 90일(3개월), 같은 규칙 내 제외 성분은 그대로
A("syn-23-attr-days-other-90", "속성 변경", "synthetic",
  "Other medicines (non-prescription): the carried supply may not exceed two months' worth of the approved maximum daily dose. Topical, eye, patch, nasal and ear forms are not covered.",
  "Other medicines (non-prescription): the carried supply may not exceed three months' worth of the approved maximum daily dose. Topical, eye, patch, nasal and ear forms are not covered.",
  {"days-supply-other": DOT, "psychotropic-zolpidem": ZR},
  {"days-supply-other": ed(DOT, maxDays=90)}, "auto_update",
  [tn("n1", apap, 180, NR, "normal", "1일 최대 2정, 90일=180정은 이하"), tn("b1", apap, 181, AR, "boundary", "181정은 90일 초과"),
   tn("e1", apap, 150, NR, "exception", "예전(60일=120정)에는 초과였던 150정이 이제 허용"),
   tn("r1", zol, 30, NR, "regression", "졸피뎀 300mg 한도 규칙은 변경 없음"), tn("r2", zol, 31, AR, "regression", "졸피뎀 310mg 초과, 변경 없음")],
  "합성: 2개월(60일) -> 3개월(90일), 1개월=30일 환산", NOTE + "파일럿에서 일수 한도 변경이 코드 수정으로 분류된 사례가 있어 그 상황을 재현. 3개월=90일 환산")
# 24: 디아제팜 1200mg -> 0.9 g (단위 환산), 표의 클로나제팜·로라제팜은 그대로
A("syn-24-attr-diazepam-grams", "속성 변경", "synthetic",
  "Psychotropic carry limits: diazepam 1,200 mg; clonazepam 180 mg; lorazepam 90 mg.",
  "Psychotropic carry limits: diazepam 0.9 g; clonazepam 180 mg; lorazepam 90 mg.",
  {"psychotropic-diazepam": DIA, "psychotropic-clonazepam": CLO, "psychotropic-lorazepam": LOR},
  {"psychotropic-diazepam": ed(DIA, maximum=900)}, "auto_update",
  [tn("n1", dia5, 180, NR, "normal", "5mg x 180 = 900 mg 정확히 한도"), tn("b1", dia5, 181, AR, "boundary", "905 mg 초과"),
   tn("e1", dia5, 240, AR, "exception", "1,200 mg는 예전 한도였으나 이제 초과"),
   tn("r1", clo05, 360, NR, "regression", "혼동 대상: 클로나제팜 0.5mg x 360 = 180 mg 정확히 한도(변경 없음)"),
   tn("r2", clo05, 361, AR, "regression", "클로나제팜 180.5 mg 초과"), tn("r3", lor1, 90, NR, "regression", "로라제팜 90 mg 한도 이하")],
  "합성: 1,200 mg -> 0.9 g(=900 mg), 단위 환산", NOTE + "한도가 줄어드는 변경(현실성은 가정). 정책 단위는 mg 유지로 가정")
# 25: 브로마제팜 450mg -> 0.3 g, 표의 비슷한 벤조디아제핀 그대로
A("syn-25-attr-bromazepam-300", "속성 변경", "synthetic",
  "Benzodiazepine carry limits: bromazepam 450 mg; etizolam 90 mg; lorazepam 90 mg.",
  "Benzodiazepine carry limits: bromazepam 0.3 g; etizolam 90 mg; lorazepam 90 mg.",
  {"psychotropic-bromazepam": BRO, "psychotropic-etizolam": ETI, "psychotropic-lorazepam": LOR},
  {"psychotropic-bromazepam": ed(BRO, maximum=300)}, "auto_update",
  [tn("n1", bro3, 100, NR, "normal", "3mg x 100 = 300 mg 정확히 한도"), tn("b1", bro3, 101, AR, "boundary", "303 mg 초과"),
   tn("e1", bro3, 150, AR, "exception", "450 mg는 예전 한도였으나 초과"),
   tn("r1", eti05, 180, NR, "regression", "혼동 대상: 에티졸람 0.5mg x 180 = 90 mg 한도 이하(변경 없음)"),
   tn("r2", eti05, 181, AR, "regression", "에티졸람 90.5 mg 초과"), tn("r3", lor1, 91, AR, "regression", "로라제팜 91 mg 초과")],
  "합성: 450 mg -> 0.3 g(=300 mg)", NOTE + "g->mg 환산. 같은 표의 다른 성분 한도는 그대로")
# 26: 노르에페드린 50% -> 30%, 비슷한 에페드린(10%)·메틸에페드린(10%) 규칙은 그대로
nor30 = m("200000019", "norephedrine", 148, 400, 3, salt="hydrochloride")  # 29.8%
nor32 = m("200000020", "norephedrine", 160, 400, 3, salt="hydrochloride")  # 32.2%
A("syn-26-attr-norephedrine-30pct", "속성 변경", "synthetic",
  "Norephedrine and phenylpropanolamine: 50% or less (free base). Ephedrine, pseudoephedrine and methylephedrine: 10% or less.",
  "Norephedrine and phenylpropanolamine: 30% or less (free base). Ephedrine, pseudoephedrine and methylephedrine: 10% or less.",
  {"norephedrine": NOR, "ephedrine-pseudoephedrine": EPH, "methylephedrine": MEPH},
  {"norephedrine": ed(NOR, maximum=30)}, "auto_update",
  [tn("n1", nor20, 1, NR, "normal", "20.1%는 이전·이후 모두 허용"), tn("b1", nor30, 1, NR, "boundary", "29.8%는 30% 이하"),
   tn("b2", nor32, 1, AR, "boundary", "32.2%는 30% 초과"), tn("e1", nor60, 1, AR, "exception", "60.4%는 이전·이후 모두 초과"),
   tn("r1", eph83, 1, NR, "regression", "혼동 대상: 에페드린 8.19%는 10% 규칙(변경 없음)이라 허용"),
   tn("r2", mep, 1, NR, "regression", "혼동 대상: 메틸에페드린 8.31%는 10% 규칙(변경 없음)이라 허용"),
   tn("r3", eph123, 1, AR, "regression", "에페드린 12.3%는 10% 초과, 변경 없음")],
  "합성: 한 줄(노르에페드린 50%->30%)만 변경", NOTE + "유리염기 환산(염산염 0.8057)을 적용한 농도로 추론. 같은 표에 10% 줄이 3개 있어 헷갈릴 수 있음")
# 27: 코데인 초과 시 처분 승인 -> 금지
A("syn-27-attr-codeine-onexceed", "속성 변경", "synthetic",
  "Codeine and dihydrocodeine: preparations containing 1% or less are excluded. Preparations above 1% require a narcotics import permit.",
  "Codeine and dihydrocodeine: preparations containing 1% or less are excluded. Preparations above 1% may not be brought into Japan.",
  {"codeine": COD, "ephedrine-pseudoephedrine": EPH, "norephedrine": NOR},
  {"codeine": ed(COD, onExceed="PROHIBITED")}, "auto_update",
  [tn("n1", c08, 1, NR, "normal", "0.8%는 1% 이하"), tn("b1", c21, 1, PR, "boundary", "2.1%는 1% 초과라 반입 불가"),
   tn("e1", d15, 1, PR, "exception", "같은 규칙의 디히드로코데인 1.5%도 반입 불가"),
   tn("r1", eph123, 1, AR, "regression", "혼동 대상: 에페드린 12.3% 초과는 여전히 승인 필요(다른 규칙)"),
   tn("r2", nor60, 1, AR, "regression", "노르에페드린 60.4%는 승인 필요, 변경 없음")],
  "합성: 초과 시 승인 -> 금지", NOTE + "onExceed만 PROHIBITED로 바꾸고 requiredProcedure는 남기는 것을 정답으로 가정(사람이 확인). PROHIBITED일 때 절차 필드 허용 여부는 검증 통과로 확인")
# ---------- 조건 변경 6건 ----------
# 30: 디아제팜 규칙에 clobazam 추가
A("syn-30-cond-add-clobazam", "조건 변경", "synthetic",
  "Diazepam: up to 1,200 mg in total may be carried in. Clonazepam 180 mg.",
  "Diazepam and clobazam: up to 1,200 mg in total (each) may be carried in. Clonazepam 180 mg.",
  {"psychotropic-diazepam": DIA, "psychotropic-clonazepam": CLO},
  {"psychotropic-diazepam": ed(DIA, tgt=["diazepam", "clobazam"])}, "auto_update",
  [tn("n1", clb10, 120, NR, "normal", "클로바잠 10mg x 120 = 1,200 mg 정확히 한도"), tn("b1", clb10, 121, AR, "boundary", "1,210 mg 초과"),
   tn("e1", dia5, 241, AR, "exception", "디아제팜 1,205 mg 초과, 기존 규칙 유지"),
   tn("r1", dia5, 240, NR, "regression", "디아제팜 1,200 mg 한도 이하, 변경 없음"),
   tn("r2", clo05, 361, AR, "regression", "혼동 대상: 클로나제팜(비슷한 이름) 180.5 mg 초과, 변경 없음")],
  "합성: 같은 규칙의 대상 성분에 clobazam 추가(수치 불변)", NOTE + "변경 전 정책에 clobazam 규칙이 없다고 가정(실제 정책에는 별도 파일이 있을 수 있음). 변경 후 clobazam은 디아제팜과 같은 1,200 mg로 추론")
# 31: 일수 규칙의 제외 성분에 codeine 추가
A("syn-31-cond-days-exclude-codeine", "조건 변경", "synthetic",
  "Other medicines (non-prescription): two months' supply limit. This rule does not apply to dosage forms topical, eye, patch, nasal, ear, or to the listed narcotic ingredients.",
  "Other medicines (non-prescription): two months' supply limit. This rule does not apply to dosage forms topical, eye, patch, nasal, ear, or to the listed narcotic ingredients, nor to codeine preparations.",
  {"days-supply-other": DOT, "codeine": COD},
  {"days-supply-other": ed(DOT, excludedIngredients=sorted(DOT["parameters"]["excludedIngredients"] + ["codeine"]))}, "auto_update",
  [tn("n1", c05, 300, NR, "normal", "코데인 0.5%는 일수 규칙에서 제외되어 농도 규칙(1% 이하)만 적용, 허용"),
   tn("e1", c20, 300, AR, "exception", "코데인 2%는 농도 규칙으로 승인 필요(변경 전후 동일)"),
   tn("r1", apap, 120, NR, "regression", "같은 규칙 대상인 아세트아미노펜 120정은 여전히 일수 한도 이하"),
   tn("r2", apap, 121, AR, "regression", "혼동 대상: 아세트아미노펜 121정은 60일 초과, 일수 규칙 유지"),
   tn("b1", c05, 121, NR, "boundary", "코데인 제품은 121정이어도 일수 규칙 비적용(변경 전에는 초과로 승인 필요였음)")],
  "합성: 일수 한도 규칙에 코데인 제품 예외 신설(제외 성분 목록 추가)", NOTE + "excludedIngredients가 조건 변경에 해당하는지는 가정. 제외된 성분은 다른 규칙(농도)만 적용된다고 추론")
# 32: 디아제팜 필요 절차 변경(판정은 동일)
A("syn-32-cond-diazepam-procedure", "조건 변경", "synthetic",
  "Diazepam: up to 1,200 mg may be carried in with a doctor's certificate when above the limit.",
  "Diazepam: up to 1,200 mg may be carried in. Amounts above the limit require an import confirmation (yunyu kakunin) obtained in advance.",
  {"psychotropic-diazepam": DIA, "psychotropic-clonazepam": CLO},
  {"psychotropic-diazepam": ed(DIA, requiredProcedure="IMPORT_CONFIRMATION")}, "auto_update",
  [tn("n1", dia5, 240, NR, "normal", "1,200 mg 한도 이하"), tn("b1", dia5, 241, AR, "boundary", "1,205 mg 초과, 승인 필요(절차만 바뀜)"),
   tn("r1", clo05, 360, NR, "regression", "클로나제팜 180 mg 한도 이하"), tn("r2", clo05, 361, AR, "regression", "클로나제팜 초과, 절차 변경 없음")],
  "합성: 초과 시 필요 절차 DOCTOR_CERTIFICATE -> IMPORT_CONFIRMATION(수치 불변)", NOTE + "필요 절차 코드가 엔진에서 허용되는지, 판정이 같아서 판정 테스트로는 구분되지 않는 변경이므로 Delta 비교로 채점해야 함")
# 33: 졸피뎀 규칙에 zopiclone 추가, 비슷한 eszopiclone은 제외
A("syn-33-cond-add-zopiclone", "조건 변경", "synthetic",
  "Zolpidem: up to 300 mg in total may be carried in. Eszopiclone and zopiclone are not listed.",
  "Zolpidem and zopiclone: up to 300 mg in total (each) may be carried in. Eszopiclone is not listed.",
  {"psychotropic-zolpidem": ZR, "psychotropic-alprazolam": ALP_},
  {"psychotropic-zolpidem": ed(ZR, tgt=["zolpidem", "zopiclone"])}, "auto_update",
  [tn("n1", zpc, 40, NR, "normal", "졸피클론 7.5mg x 40 = 300 mg 정확히 한도"), tn("b1", zpc, 41, AR, "boundary", "307.5 mg 초과"),
   tn("r1", zol, 31, AR, "regression", "졸피뎀 310 mg 초과, 변경 없음"), tn("r2", zol, 30, NR, "regression", "졸피뎀 300 mg 한도 이하"),
   tn("r3", alp, 73, AR, "regression", "알프라졸람 73 mg 초과, 변경 없음")],
  "합성: 대상 성분에 zopiclone 추가(eszopiclone은 대상 아님)", NOTE + "eszopiclone(비슷한 이름)을 일부러 제외로 서술. 판정은 zopiclone만 확인(eszopiclone 판정은 변경 후 정책에 규칙이 없어 기대값이 모호해 제외)")
# 34: 코데인 규칙에서 디히드로코데인 제외(일반 마약 규칙 적용)
A("syn-34-cond-narrow-dihydrocodeine", "조건 변경", "synthetic",
  "Codeine and dihydrocodeine: preparations containing 1% or less are excluded from the narcotics controls. Narcotics otherwise require a narcotics import permit.",
  "Codeine: preparations containing 1% or less are excluded from the narcotics controls. Dihydrocodeine is removed from this table. Narcotics otherwise require a narcotics import permit.",
  {"codeine": COD, "narcotics": NARC, "ephedrine-pseudoephedrine": EPH},
  {"codeine": ed(COD, tgt=["codeine"])}, "auto_update",
  [tn("n1", c08, 1, NR, "normal", "코데인 0.8%는 1% 이하라 제외, 변경 없음"), tn("b1", c21, 1, AR, "boundary", "코데인 2.1%는 1% 초과"),
   tn("e1", d08, 1, UK, "exception", "디히드로코데인 0.8%는 예전에는 제외(허용)였으나 이제 이 규칙 대상이 아니고 다른 규칙도 없어 UNKNOWN(허용이 아님)"),
   tn("r1", c10, 1, NR, "regression", "혼동 대상: 코데인 정확히 1.0%는 여전히 제외"),
   tn("r2", c30, 1, AR, "regression", "코데인 3% 초과, 변경 없음")],
  "합성: 코데인 규칙의 대상 성분 축소(디히드로코데인 제거)", NOTE + "디히드로코데인은 jp-narcotics 그룹 규칙 대상이 아니라 코데인 규칙이 유일한 규칙이므로 대상에서 빠지면 적용 규칙이 없어 UNKNOWN이 된다고 추론(처음에는 승인 필요로 추론했다가 정책 그룹 구성을 보고 정정). 사람이 확인: 실제 규정에서 디히드로코데인 제외가 '무제한 허용'인지 '승인 필요'인지")
NOR35 = ed(NOR, tgt=['norephedrine', 'phenylpropanolamine', 'pseudoephedrine'])
NOR35['parameters']['calculation']['freeBaseFactors']['pseudoephedrine'] = {'hydrochloride': 0.8192, 'sulfate': 0.7712}
# 35: 에페드린 규칙에서 조건 동일, 노르에페드린을 같은 규칙으로 병합? -> 대신 슈도에페드린 제거
A("syn-35-cond-narrow-pseudoephedrine", "조건 변경", "synthetic",
  "Ephedrine and pseudoephedrine: 10% or less (free base). Norephedrine: 50% or less.",
  "Ephedrine: 10% or less (free base). Pseudoephedrine is now listed with norephedrine and phenylpropanolamine at 50% or less.",
  {"ephedrine-pseudoephedrine": EPH, "norephedrine": NOR, "methylephedrine": MEPH},
  {"ephedrine-pseudoephedrine": ed(EPH, tgt=["ephedrine"]), "norephedrine": NOR35}, "auto_update",
  [tn("n1", pse51, 1, NR, "normal", "슈도에페드린 5.08%는 50% 기준 규칙으로 허용"), tn("e1", eph83, 1, NR, "exception", "에페드린 8.19%는 10% 이하, 변경 없음"),
   tn("b1", eph123, 1, AR, "boundary", "에페드린 12.3%는 10% 초과, 변경 없음"),
   tn("r1", mep, 1, NR, "regression", "혼동 대상: 메틸에페드린 8.31% 10% 이하(변경 없음)"), tn("r2", nor60, 1, AR, "regression", "노르에페드린 60.4%는 50% 초과, 변경 없음")],
  "합성: 슈도에페드린이 10% 규칙에서 50% 규칙으로 이동(두 파일 동시 수정)", NOTE + "슈도에페드린의 50% 기준 이동 및 염산염 계수가 노르에페드린 규칙에 없어 계수 추가가 필요할 수 있음(엔진 검증으로 확인). 두 파일을 함께 바꾸는 어려운 사례. 현실성 낮음, 사람 확인 필요")
if __name__ == "__main__":
    for s in B.SC:
        if s["id"] in OUT_IDS:
            (Path(SD) / f"{s['id']}.json").write_text(json.dumps(s, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    (Path(SD) / "_added_attr_cond.txt").write_text("\n".join(i + ".json" for i in OUT_IDS) + "\n")
    print(len(OUT_IDS))
