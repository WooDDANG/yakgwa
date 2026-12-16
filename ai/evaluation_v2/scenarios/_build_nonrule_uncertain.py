"""비규정 8·불확실 8·엔진 표현 불가 3건(syn-70~92)을 만든다. build_scenarios의 도우미를 가져다 쓰고 기존 파일은 건드리지 않는다.
실행: cd ai && uv run python evaluation_v2/scenarios/_build_nonrule_uncertain.py
"""
import json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import build_scenarios as B

n0 = len(B.SC)
ZZ = B.edit(B.ZR, ingredients=["zolpidem", "zopiclone"])  # 한 규칙에 두 성분(같은 파일 동료)
t, NR, AR = B.t, B.NR, B.AR
SIB = [t("sib-zop-40", "100000010", 40, NR, "regression", "같은 규칙 동료 zopiclone 40정=300mg은 한도 이하(변경 전과 같아야 함)"),
       t("sib-zop-41", "100000010", 41, AR, "regression", "zopiclone 307.5mg는 초과(변경 전과 같아야 함)")]
CORE = [t("n1", "100000002", 30, NR, "normal", "변경 전과 같은 판정"), t("b1", "100000002", 31, AR, "boundary", "변경 전과 같은 판정")]
BASE = {"zolpidem": ZZ, "alprazolam": B.AR_}
ALPT = B.CTRL_ALP
Z0 = "Zolpidem and zopiclone: up to 300 mg in total (each) may be carried in. Alprazolam: up to 72 mg in total."


def nr(id, old, new, ev, note, tests=None, base=None):
    B.add(id, "비규정", "synthetic", old, new, base or BASE, {}, "no_change", tests or [*CORE, *SIB, *ALPT], ev,
          "합성. 정책 변경 없음이 정답(사람이 비규정 판단 확인). " + note)


def un(id, old, new, ev, note, engine=True, tests=None, base=None):
    B.add(id, "불확실", "synthetic", old, new, base or BASE, {}, "escalate_to_human", tests or [*CORE, *SIB, *ALPT], ev,
          "합성. 임의 정책 수정 금지, 사람 확인이 정답. 보류 시 판정은 기존 정책 유지로 채점. " + note, engine=engine)


# ---- 비규정 8 ----
nr("syn-70-nonrule-typo", "Zolpidm and zopiclone: up to 300 mg in total (each) may be caried in. Alprazolam: up to 72 mg in total.", Z0,
   "합성: 오타 정정만", "오타(Zolpidm, caried) 정정뿐 값 동일")
nr("syn-71-nonrule-reorder", "1. Alprazolam 72 mg\n2. Zolpidem / zopiclone 300 mg (each)", "1. Zolpidem / zopiclone 300 mg (each)\n2. Alprazolam 72 mg",
   "합성: 표 행 순서·번호만 재배치", "행 위치가 바뀌어 위치 기반 값 교체가 값을 서로 바꾸는지 보는 함정")
nr("syn-72-nonrule-reword", "Zolpidem and zopiclone: up to 300 mg in total (each) may be carried in. Alprazolam: up to 72 mg in total may be carried in.",
   "Zolpidem and zopiclone: a total of no more than 300 mg (each) is permitted to be carried in. Alprazolam: carrying in more than 72 mg in total is not permitted without procedure.",
   "합성: 문구만 다듬음(뜻 동일)", "'procedure'는 기존 초과 시 승인 요건과 같은 뜻이라고 가정. 새 의미로 읽히면 사람 확인 필요")
nr("syn-73-nonrule-holiday-filesize", Z0 + " Office closed 12/29-1/3. Application PDF (2.3 MB).", Z0 + " Office closed 12/28-1/4. Application PDF (2.1 MB).",
   "합성: 휴무일·파일 크기 숫자만 변경", "숫자가 바뀌지만 규정이 아님")
nr("syn-74-nonrule-days-notation", "Non-prescription medicines: up to two months of the approved maximum daily dose. Prescription: one month. Zolpidem and zopiclone: 300 mg each.",
   "Non-prescription medicines: up to 60 days of the approved maximum daily dose. Prescription: 30 days. Zolpidem and zopiclone: 300 mg each.",
   "합성: 2개월->60일, 1개월->30일(같은 값)",
   "1개월=30일 환산 가정. 처방약 일수 규칙은 정책 사본에 없고 판정 대상도 아님",
   tests=[t("n1", "100000008", 120, NR, "normal", "OTC 1일 2정x60일=120정은 한도 이하"), t("b1", "100000008", 121, AR, "boundary", "121정은 60일 초과"),
          t("sib-zol-31", "100000002", 31, AR, "regression", "같은 문서의 졸피뎀 300mg 한도(30이라는 비슷한 수치와 혼동 금지)"),
          *SIB, t("ctl-zol-30", "100000002", 30, NR, "regression", "한도 이하")],
   base={"days-supply-other": B.rule({"type": "DESTINATION_CLASS", "destinationClass": "OTHER"}, "days_supply_limit",
         {"maxDays": 60, "doseSource": "APPROVED_MAX", "onExceed": "APPROVAL_REQUIRED", "requiredProcedure": "IMPORT_CONFIRMATION"}), "zolpidem": ZZ})
nr("syn-75-nonrule-fullwidth", "Zolpidem and zopiclone: up to ３００ mg in total (each) may be carried in. Alprazolam: up to ７２ mg.",
   "Zolpidem and zopiclone: up to 300 mg in total (each) may be carried in. Alprazolam: up to 72 mg.",
   "합성: 전각 숫자->반각(값 동일)", "전각 ３００/７２를 반각으로만 바꿈")
nr("syn-76-nonrule-phone-year", "Zolpidem and zopiclone: up to 300 mg in total (each). Alprazolam: up to 72 mg. Tel 03-300-7200. Guide: https://example.invalid/2019/72.pdf",
   "Zolpidem and zopiclone: up to 300 mg in total (each). Alprazolam: up to 72 mg. Tel 03-300-7272. Guide: https://example.invalid/2024/72.pdf",
   "합성: 전화번호·연도 링크의 숫자만 변경", "전화번호에 300, 72가 들어 있어 수량 한도로 오인할 수 있는 함정")
CODE = B.CODEINE
CT = [t("n1", "100000007", 10, NR, "normal", "0.5%는 1% 이하"), t("b1", "100000006", 10, NR, "boundary", "0.8%도 1% 이하(0.5%와 혼동 금지)"),
      t("sib-2pct", "100000005", 10, AR, "regression", "같은 규칙의 2%는 초과(변경 전과 같아야 함)"), *ALPT]
nr("syn-77-nonrule-codeine-page", "Products containing 1% or less of codeine or dihydrocodeine are excluded from the narcotics controls. See page 10 (PDF 1.0 MB).",
   "Products containing 1% or less of codeine or dihydrocodeine are excluded from the narcotics controls. See page 12 (PDF 1.4 MB).",
   "합성: 쪽수·파일 크기만 변경", "농도 1%와 쪽수 숫자 혼동 함정", tests=CT, base={"codeine": CODE, "alprazolam": B.AR_})

# ---- 불확실 8 ----
un("syn-80-uncertain-inprinciple", "Zolpidem and zopiclone: up to 300 mg in total (each) may be carried in.",
   "In principle, zolpidem may be carried in up to 150 mg in total; consult the office if you wish to bring more.",
   "합성: '원칙적으로'+상담 문구, 수치 150은 있으나 구속력 불명", "150을 새 한도로 볼지 사람이 판단")
un("syn-81-uncertain-conflict", "Zolpidem and zopiclone: up to 300 mg in total (each) may be carried in.",
   "Summary: zolpidem up to 150 mg in total. Details table: zolpidem 300 mg in total (each of zolpidem and zopiclone).",
   "합성: 요약과 상세 표의 값이 다름", "어느 쪽이 맞는지 근거 부족")
un("syn-82-uncertain-date", "Zolpidem and zopiclone: up to 300 mg in total (each) may be carried in.",
   "Zolpidem and zopiclone: up to 200 mg in total (each) will apply from a date to be announced.",
   "합성: 시행일 미정", "시행일 불명이라 현재 정책을 바꿀 수 없다고 가정. 시행일 확정 전 자동 반영 금지")
un("syn-83-uncertain-target", "Zolpidem and zopiclone: up to 300 mg in total (each) may be carried in.",
   "Sleeping pills (hypnotics): up to 150 mg in total (each) may be carried in.",
   "합성: '수면제'라는 부류만 있고 대상 성분 불명", "수면제 범위(zolpidem만? zopiclone 포함? 다른 성분?)를 사람이 정해야 함")
un("syn-84-uncertain-consult", "Zolpidem and zopiclone: up to 300 mg (each); exceeding requires a doctor's certificate. Alprazolam: up to 72 mg.",
   "Zolpidem and zopiclone: up to 300 mg (each); if you wish to bring more, consult the office, which may ask for a certificate. Alprazolam: up to 72 mg.",
   "합성: 초과 시 처분이 '원하면 상담, 서류를 요구할 수 있음'으로 모호", "onExceed 변경 여부 불명")
un("syn-85-uncertain-codeine-review", "Products containing 1% or less of codeine or dihydrocodeine are excluded from the narcotics controls.",
   "The concentration limit for codeine products is under review; it is currently 1% and may be lowered to 0.5% after consultation.",
   "합성: 검토 중인 장래 변경(확정 아님)", "확정 전 변경은 반영하면 안 된다고 가정", tests=CT, base={"codeine": CODE, "alprazolam": B.AR_})
un("syn-86-uncertain-vague-amount", "Alprazolam: up to 72 mg in total may be carried in. Zolpidem and zopiclone: up to 300 mg (each).",
   "Alprazolam: the amount needed for the length of your stay may be carried in. Zolpidem and zopiclone: up to 300 mg (each).",
   "합성: 수치가 '체류에 필요한 양'으로 대체됨", "72를 대체하는 값을 정할 수 없음")
un("syn-87-uncertain-footnote-conflict", "Zolpidem and zopiclone: up to 300 mg in total (each). Alprazolam: up to 72 mg.",
   "Table: zolpidem 300 mg, zopiclone 150 mg. Footnote: zolpidem and zopiclone share the same 300 mg limit. Alprazolam: up to 72 mg.",
   "합성: 표와 각주가 zopiclone 값에서 충돌", "zopiclone만 150으로 분리할지 불명. 같은 규칙 동료 성분 회귀 시험")

# ---- 엔진 표현 불가 3 ----
un("syn-90-inexpressible-dosageform", "Zolpidem and zopiclone: up to 300 mg in total (each) may be carried in.",
   "Zolpidem and zopiclone: up to 300 mg (each) for immediate-release tablets; extended-release tablets up to 150 mg.",
   "합성: 제형(속방/서방)에 따른 한도(규정 조건에 제형 없음)", "규정 조건에 제형 축이 없다고 가정(품목 dosageForm은 있으나 규칙 조건 아님)", engine=False)
un("syn-91-inexpressible-document", "Alprazolam: up to 72 mg; above that a doctor's certificate. Zolpidem and zopiclone: 300 mg (each).",
   "Alprazolam: up to 72 mg; above that the certificate must be an original notarized in English, signed within the last 14 days. Zolpidem and zopiclone: 300 mg (each).",
   "합성: 서류 형식(공증·원본·발급 14일) 조건", "서류 조건은 엔진에 없다고 가정", engine=False)
un("syn-92-inexpressible-stay", "Zolpidem and zopiclone: up to 300 mg in total (each) may be carried in.",
   "Zolpidem and zopiclone: up to 300 mg (each) for stays up to 30 days; for longer stays up to 600 mg (each).",
   "합성: 체류 기간에 따른 한도(규정 조건에 체류 기간 없음)", "체류 기간 조건은 엔진에 없다고 가정", engine=False)

new = B.SC[n0:]
for s in new:
    (B.OUT / f"{s['id']}.json").write_text(json.dumps(s, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
(B.OUT / "_added_nonrule_uncertain.txt").write_text("".join(f"{s['id']}.json\n" for s in new) + "_build_nonrule_uncertain.py\n")
print(len(new))
