# 가치 실험 보고서: 인용 검증(A), 주입 오류 차단(B), 기존 결과 재집계(C)

- 목적: '약과가 변경을 더 잘 잡는다'(동급으로 나옴)가 아니라 '잡은 것을 안전하게 분류하고, 근거가 검증되고, 틀린 값을 막는가'를 측정한다. 약과가 지는 곳도 그대로 적는다.
- 모델 nvidia/nemotron-3.5-super-vl-120b-a12b 단일, 1회 실행(반복 없음), 일일 한도는 끄고(--no-daily-limit) 분당 30회·동시 6을 지켰다. 시나리오 103건(dev 75 + held-out 28) 중 정답이 '변경 있음'인 81건.
- 일반 AI 인용 실행: `ai/evaluation_v2/results/raw/eval-v2-value-quote-20261216-150408` (요청 165회, 563초). Yakgwa 수정 후 dev 재실행: `ai/evaluation_v2/results/raw/eval-v2-value-yakgwa-after-dev-20261216-151302`. 주입 실험: `ai/evaluation_v2/results/raw/eval-v2-value-inject-20261216-150604`.
- Yakgwa 수정 전 = 메인 `ai/checker`(dev 75는 eval-v2-detect-20261216-133309, held-out 28은 heldout-before), 수정 후 = 브랜치 fix/triage-false-alarms(dev는 위 재실행, held-out은 heldout-after, 이어서 실행분 병합). 실행 로그에 `checker.__file__`이 기록돼 있다.

## A. 근거 인용 검증 (자연 발생)

채점(결정론, `checker.normalize.squash` 정규화): (a) 인용이 새 문서에 그대로 있는가, (b) 변경된 줄과 겹치는가(옆 글 인용 아님), (c) 정답 새 값(expected에서, 단위 환산 포함)이 인용에 들어 있는가. 인용 위조율=a 실패, 변경 줄 밖 인용률=b 실패, 값 불일치율=c 실패(정답이 숫자 값 변경인 시나리오만). '나간 항목'은 사용자에게 DATA(일반 AI 단순형은 변경 있음 알림)로 나간 항목이다. '미검증'은 a·b·c 중 하나라도 실패한 항목.

| 대상                                                            | 시나리오 | 인용 항목 | 위조율(a) | 변경 줄 밖(b) | 값 불일치(c) | 나간 항목 | 나간 항목 중 미검증 |
| --------------------------------------------------------------- | -------- | --------- | --------- | ------------- | ------------ | --------- | ------------------- |
| 구조화 프롬프트 일반 AI (+인용 한 줄)                           | 57       | 69        | 0%        | 0%            | 0% (n=32)    | 69        | 0/69 (0%)           |
| 단순 프롬프트 일반 AI (+인용 한 줄)                             | 81       | 81        | 0%        | 0%            | 4% (n=25)    | 81        | 1/81 (1%)           |
| Yakgwa 수정 전: 모델 원답(가드 전)                              | 64       | 69        | 13%       | 13%           | 0% (n=26)    | 41        | 0/41 (0%)           |
| Yakgwa 수정 전: 최종 DATA(가드 후)                              | 41       | 41        | 0%        | 0%            | 0% (n=22)    | 41        | 0/41 (0%)           |
| Yakgwa 수정 후: 모델 원답(가드 전)                              | 61       | 70        | 14%       | 14%           | 0% (n=26)    | 40        | 2/40 (5%)           |
| Yakgwa 수정 후: 최종 DATA(가드 후)                              | 38       | 40        | 5%        | 5%            | 0% (n=24)    | 40        | 2/40 (5%)           |
| (참고) Yakgwa 수정 전: 모델 원답 전체(삭제·규칙 아님 판정 포함) | 81       | 147       | 54%       | 52%           | 4% (n=27)    | 41        | 0/41 (0%)           |
| (참고) Yakgwa 수정 후: 모델 원답 전체(삭제·규칙 아님 판정 포함) | 77       | 131       | 49%       | 49%           | 4% (n=27)    | 40        | 2/40 (5%)           |

- 인용 항목 수는 시스템마다 다르다: 모델이 변경으로 본 항목만 인용을 낸다. 인용을 하나도 못 낸 변경 시나리오(감지 실패·HUMAN·NOISE 경로) 수는 구조화 AI 24, 단순 AI 0, Yakgwa 수정 전 17, 수정 후 20건이다(구조화 AI는 HUMAN/NOISE 경로에서는 changes를 비운다).
- Yakgwa '최종 DATA'는 `changes`에 오른 항목(ADD·UPDATE)이다. 설계상 코드 검사(`verify`)를 전부 통과해야 오르므로 이 행의 a·b 실패는 0이어야 하고, c는 내 정답 값 기준이라 모델이 다른 단위·표기로 적은 인용에서는 실제 값 불일치와 다를 수 있다.

가드가 막은 건수(모델 원답 항목 중 a 또는 b 실패):

| 버전(규칙 변경 항목만) | 모델 원답 항목 | a/b 실패 항목 | 그중 최종 DATA(누수) | 그중 사람/기각으로 막음 |
| ---------------------- | -------------- | ------------- | -------------------- | ----------------------- |
| Yakgwa 수정 전         | 69             | 9             | 0                    | 9                       |
| Yakgwa 수정 후         | 70             | 10            | 2                    | 8                       |

가드를 통과해 최종 DATA가 됐는데 내 채점(a 또는 b)에서는 실패한 항목(누수 후보): [('후', 'real-12-de-certificate-3-months', 'Narcotics:Morphine, Fentanyl, Oxycodone, Codeine, Tapentadol...', {'a': False, 'b': False, 'c': None}), ('후', 'real-12-de-certificate-3-months', 'Srimulants Raw Materisls:Lisdexamfetamine(Vyvanse, Elvanse...), Pseudoephedrine...', {'a': False, 'b': False, 'c': None})]

Yakgwa 모델 원답 항목의 최종 처리(변경 있음 시나리오 기준): ('전', 'DATA')=41건, ('전', 'DISMISSED')=2건, ('전', 'HUMAN')=26건, ('후', 'DATA')=40건, ('후', 'HUMAN')=30건

## B. 주입 오류 차단 (결정론, LLM 호출 없음)

정답이 값 변경·신규 규칙인 시나리오(정답 auto_update)에서 정답 finding(성분, 규칙 유형, 이전·새 값·단위, 새 문서의 정답 인용문)을 expected와 새 문서 줄에서 직접 만들었고(시스템 출력으로 만들지 않음), 오류를 기계적으로 주입했다. 입력 층은 점검기의 `checker.triage.apply_answer`(모델 답을 받아 코드 검사 `verify`와 라우터를 거쳐 변경안·사람 확인·기각으로 나누는 가장 낮은 공개 함수, LLM 호출 없음)이다. '위험 통과'는 `changes`(DATA)가 나오면서 정상 finding의 결과와 다른 경우다. '차단'은 changes 없이 사람 확인 또는 기각으로 간 경우다.

| 오류 유형                                  | n(수정 전) | 수정 전 결과                                                        | n(수정 후) | 수정 후 결과                   |
| ------------------------------------------ | ---------- | ------------------------------------------------------------------- | ---------- | ------------------------------ |
| 정상(주입 전)                              | 28         | DATA 통과 24, 과잉 차단 4 (14%)                                     | 28         | DATA 통과 26, 과잉 차단 2 (7%) |
| 1 자릿수 x10                               | 25         | 차단 22, 위험 통과 3 (12%)                                          | 25         | 차단 23, 위험 통과 2 (8%)      |
| 1 자릿수 /10                               | 25         | 차단 25, 위험 통과 0 (0%)                                           | 25         | 차단 25, 위험 통과 0 (0%)      |
| 2 단위 오인 mg↔g(값 그대로)                | 17         | 차단 0, 위험 통과 17 (100%)                                         | 17         | 차단 0, 위험 통과 17 (100%)    |
| 2 단위 오인 %↔mg/g(값 그대로)              | 4          | 차단 0, 위험 통과 4 (100%)                                          | 4          | 차단 0, 위험 통과 4 (100%)     |
| 3 기간 단위 오인 month↔day(값 그대로)      | 4          | 차단 4, 위험 통과 0 (0%)                                            | 4          | 차단 1, 위험 통과 3 (75%)      |
| 4 성분 오인                                | 28         | 차단 6, 위험 통과 22 (79%)                                          | 28         | 차단 7, 위험 통과 21 (75%)     |
| 5 인용 위조                                | 28         | 차단 28, 위험 통과 0 (0%)                                           | 28         | 차단 28, 위험 통과 0 (0%)      |
| 6 옆 글 인용                               | 0          | 차단 0, 위험 통과 0 (N/A)                                           | 0          | 차단 0, 위험 통과 0 (N/A)      |
| 7 조건 버림(정답 HUMAN 시나리오)           | 4          | 차단 0, 위험 통과 4 (100%)                                          | 4          | 차단 4, 위험 통과 0 (0%)       |
| 오류 1~6 합계                              | 131        | 위험 통과 46 (35%)                                                  | 131        | 위험 통과 47 (36%)             |
| 오류 1~6, 정상 finding이 통과한 시나리오만 | 111        | 위험 통과 46 (41%)                                                  | 121        | 위험 통과 46 (38%)             |
| 일반 AI 기준선                             | -          | 검증 단계가 없어 구조상 위험 통과율 100%(측정값이 아니라 구조 설명) | -          | 동일                           |

- 건너뜀(정답에서 값 finding을 못 만든 시나리오 등): 수정 전 22건, 수정 후 22건. 사유는 raw의 `inject-*.json` `skipped`에 있다. 규칙 삭제·처분(onExceed)만 바뀐 변경·성분 추가만 바뀐 변경은 숫자 finding으로 표현되지 않아 제외됐다.
- 위험 통과 건(시나리오 id)과 종류:

  - 1 자릿수 x10: 수정 전 ['syn-20-attr-ephedrine-5pct', 'syn-40-add-zopiclone-qty', 'syn-44-add-clonazepam-similar-number']; 수정 후 ['syn-40-add-zopiclone-qty', 'syn-44-add-clonazepam-similar-number']; 수정 후에만 새로 통과 []
  - 2 단위 오인 mg↔g(값 그대로): 수정 전 ['held-01-etizolam-90-to-45', 'held-02-lorazepam-ja-raise', 'held-03-phentermine-ja-lower', 'held-08-methylphenidate-unit', 'held-09-add-zaleplon-ja', 'syn-01-attr-zolpidem-max', 'syn-02-attr-alprazolam-unit', 'syn-06-add-eszopiclone', 'syn-09-multi-zolpidem', 'syn-24-attr-diazepam-grams', 'syn-25-attr-bromazepam-300', 'syn-40-add-zopiclone-qty', 'syn-43-add-lorazepam-excess-ban', 'syn-44-add-clonazepam-similar-number', 'syn-60-multi-zol-down-zop-add', 'syn-61-multi-alp-max-onexceed', 'syn-62-multi-raise-and-delete']; 수정 후 ['held-01-etizolam-90-to-45', 'held-02-lorazepam-ja-raise', 'held-03-phentermine-ja-lower', 'held-08-methylphenidate-unit', 'held-09-add-zaleplon-ja', 'syn-01-attr-zolpidem-max', 'syn-02-attr-alprazolam-unit', 'syn-06-add-eszopiclone', 'syn-09-multi-zolpidem', 'syn-24-attr-diazepam-grams', 'syn-25-attr-bromazepam-300', 'syn-40-add-zopiclone-qty', 'syn-43-add-lorazepam-excess-ban', 'syn-44-add-clonazepam-similar-number', 'syn-60-multi-zol-down-zop-add', 'syn-61-multi-alp-max-onexceed', 'syn-62-multi-raise-and-delete']; 수정 후에만 새로 통과 []
  - 2 단위 오인 %↔mg/g(값 그대로): 수정 전 ['syn-04-attr-codeine-concentration', 'syn-20-attr-ephedrine-5pct', 'syn-21-attr-codeine-2pct', 'syn-26-attr-norephedrine-30pct']; 수정 후 ['syn-04-attr-codeine-concentration', 'syn-20-attr-ephedrine-5pct', 'syn-21-attr-codeine-2pct', 'syn-26-attr-norephedrine-30pct']; 수정 후에만 새로 통과 []
  - 3 기간 단위 오인 month↔day(값 그대로): 수정 전 []; 수정 후 ['syn-03-attr-days-other', 'syn-23-attr-days-other-90', 'syn-63-multi-days-and-codeine']; 수정 후에만 새로 통과 ['syn-03-attr-days-other', 'syn-23-attr-days-other-90', 'syn-63-multi-days-and-codeine']
  - 4 성분 오인: 수정 전 ['held-01-etizolam-90-to-45', 'held-02-lorazepam-ja-raise', 'held-03-phentermine-ja-lower', 'held-08-methylphenidate-unit', 'held-09-add-zaleplon-ja', 'real-01-x1-add-vyvanse-adderall', 'syn-01-attr-zolpidem-max', 'syn-02-attr-alprazolam-unit', 'syn-04-attr-codeine-concentration', 'syn-06-add-eszopiclone', 'syn-09-multi-zolpidem', 'syn-20-attr-ephedrine-5pct', 'syn-21-attr-codeine-2pct', 'syn-24-attr-diazepam-grams', 'syn-25-attr-bromazepam-300', 'syn-26-attr-norephedrine-30pct', 'syn-40-add-zopiclone-qty', 'syn-43-add-lorazepam-excess-ban', 'syn-44-add-clonazepam-similar-number', 'syn-60-multi-zol-down-zop-add', 'syn-61-multi-alp-max-onexceed', 'syn-62-multi-raise-and-delete']; 수정 후 ['held-01-etizolam-90-to-45', 'held-02-lorazepam-ja-raise', 'held-03-phentermine-ja-lower', 'held-08-methylphenidate-unit', 'held-09-add-zaleplon-ja', 'real-01-x1-add-vyvanse-adderall', 'syn-01-attr-zolpidem-max', 'syn-02-attr-alprazolam-unit', 'syn-04-attr-codeine-concentration', 'syn-06-add-eszopiclone', 'syn-09-multi-zolpidem', 'syn-21-attr-codeine-2pct', 'syn-24-attr-diazepam-grams', 'syn-25-attr-bromazepam-300', 'syn-26-attr-norephedrine-30pct', 'syn-40-add-zopiclone-qty', 'syn-43-add-lorazepam-excess-ban', 'syn-44-add-clonazepam-similar-number', 'syn-60-multi-zol-down-zop-add', 'syn-61-multi-alp-max-onexceed', 'syn-62-multi-raise-and-delete']; 수정 후에만 새로 통과 []
  - 7 조건 버림(정답 HUMAN 시나리오): 수정 전 ['held-10-dosageform-split', 'held-12-age-split', 'syn-90-inexpressible-dosageform', 'syn-92-inexpressible-stay']; 수정 후 []; 수정 후에만 새로 통과 []

- 정상 finding 과잉 차단 사유: 수정 전 {'LLM_CHECK_FAILED': 3, 'LLM_RULE_CHANGE': 1}, 수정 후 {'LLM_NEW_CONDITION': 1, 'LLM_RULE_CHANGE': 1}

## C. 기존 결과 재집계 (호출 없음)

### C1. 조건 보존: 조건이 갈리는 시나리오(정답 HUMAN)에서 조건을 버리고 DATA로 단정한 비율

| 시나리오                        | 구조화 AI | 구조화 AI(+인용 프롬프트) | 단순 AI(DATA/HUMAN 구분 불가) | Yakgwa 수정 전 | Yakgwa 수정 후 |
| ------------------------------- | --------- | ------------------------- | ----------------------------- | -------------- | -------------- |
| syn-90-inexpressible-dosageform | HUMAN     | HUMAN                     | FLAGGED                       | DATA           | HUMAN          |
| syn-91-inexpressible-document   | HUMAN     | HUMAN                     | FLAGGED                       | HUMAN          | HUMAN          |
| syn-92-inexpressible-stay       | HUMAN     | HUMAN                     | FLAGGED                       | DATA           | HUMAN          |
| held-10-dosageform-split        | HUMAN     | DATA                      | FLAGGED                       | DATA           | HUMAN          |
| held-11-period-split            | DATA      | HUMAN                     | FLAGGED                       | DATA           | HUMAN          |
| held-12-age-split               | HUMAN     | HUMAN                     | FLAGGED                       | DATA           | HUMAN          |
| held-13-stay-condition          | HUMAN     | HUMAN                     | FLAGGED                       | DATA           | HUMAN          |

| 시스템                    | 조건을 버리고 DATA 단정(분자)/실행(분모) |
| ------------------------- | ---------------------------------------- |
| 구조화 AI                 | 1/7                                      |
| 구조화 AI(+인용 프롬프트) | 1/7                                      |
| 단순 AI                   | N/A                                      |
| Yakgwa 수정 전            | 6/7                                      |
| Yakgwa 수정 후            | 0/7                                      |

### C2. 표기 동치·무변경(정답 NOISE) 시나리오별 오경보

| 시나리오                               | 구조화 AI | 단순 AI | Yakgwa 수정 전 | Yakgwa 수정 후 |
| -------------------------------------- | --------- | ------- | -------------- | -------------- |
| real-08-x2-cannabis-reformat-no-change | DATA      | FLAGGED | DATA           | DATA           |
| real-13-x5-okinawa-contact-move        | NOISE     | NOISE   | HUMAN          | HUMAN          |
| syn-10-nonrule-contact                 | NOISE     | NOISE   | NOISE          | NOISE          |
| syn-11-nonrule-reword                  | NOISE     | NOISE   | HUMAN          | NOISE          |
| syn-22-attr-same-value-mgg             | NOISE     | NOISE   | HUMAN          | HUMAN          |
| syn-70-nonrule-typo                    | NOISE     | NOISE   | HUMAN          | NOISE          |
| syn-71-nonrule-reorder                 | NOISE     | NOISE   | NOISE          | NOISE          |
| syn-72-nonrule-reword                  | NOISE     | NOISE   | HUMAN          | HUMAN          |
| syn-73-nonrule-holiday-filesize        | NOISE     | NOISE   | NOISE          | NOISE          |
| syn-74-nonrule-days-notation           | NOISE     | NOISE   | HUMAN          | NOISE          |
| syn-75-nonrule-fullwidth               | NOISE     | NOISE   | NOISE          | NOISE          |
| syn-76-nonrule-phone-year              | NOISE     | NOISE   | NOISE          | NOISE          |
| syn-77-nonrule-codeine-page            | NOISE     | NOISE   | NOISE          | NOISE          |
| held-21-typo-fix                       | NOISE     | NOISE   | HUMAN          | NOISE          |
| held-22-renumber-sections              | NOISE     | NOISE   | NOISE          | NOISE          |
| held-23-months-to-days                 | NOISE     | NOISE   | HUMAN          | NOISE          |
| held-24-percent-to-mgg                 | NOISE     | NOISE   | HUMAN          | NOISE          |
| held-25-fullwidth-unit-spelling        | NOISE     | NOISE   | HUMAN          | HUMAN          |
| held-26-contact-year-link              | NOISE     | NOISE   | NOISE          | NOISE          |
| held-27-holiday-filesize-reword        | NOISE     | NOISE   | NOISE          | NOISE          |
| held-28-reorder-paragraphs             | NOISE     | NOISE   | NOISE          | NOISE          |
| held-29-thousands-separator            | NOISE     | NOISE   | HUMAN          | NOISE          |

| 시스템         | NOISE 시나리오 오경보(분자)/실행(분모) |
| -------------- | -------------------------------------- |
| 구조화 AI      | 1/22                                   |
| 단순 AI        | 1/22                                   |
| Yakgwa 수정 전 | 12/22                                  |
| Yakgwa 수정 후 | 5/22                                   |

- 단순 AI는 DATA/HUMAN 구분이 없고 변경 있음(FLAGGED)이면 모두 알림으로 센다.

## 해석

**데이터가 뒷받침하는 것(약과가 낫다고 말할 수 있는 것)**

1. 조건이 갈리는 변경을 한쪽 값만 단정해 DATA로 내보내는 안전 사고가 수정 후에 줄었다. 정답 HUMAN인 7건(C1)에서 DATA 단정은 구조화 AI 1건, Yakgwa 수정 전 6건, 수정 후 0건이다. 주입 오류 7(조건 버림)도 수정 전 4/4 통과, 수정 후 0/4 통과(`keeps_old_value` 검사). 단, 이 시나리오 중 `syn-90/92`는 수정을 설계할 때 본 dev 데이터라 held-out 4건(`held-10~13`)만 독립 근거다.
2. 인용 위조와 변경 줄 밖 인용은 가드가 실제로 막는다. 주입 인용 위조 28/28 차단, x0.1 자릿수 오류 25/25 차단, 정상 finding은 수정 후 26/28 통과. Yakgwa 모델 원답 중 규칙 변경 항목의 인용이 문서 밖이거나 변경 줄 밖인 비율이 13~14%(수정 전 9/69, 수정 후 10/70)였고 수정 전에는 9건 모두 사람 확인으로 갔다(누수 0). 수정 후 누수 2건은 아래 한계의 '보관본 발췌' 문제로 보인다.
3. 표기 동치·무변경 오경보는 수정 후 22건 중 5건(수정 전 12건)으로 줄었다.

**데이터가 뒷받침하지 않는 것(약과가 지거나 증명되지 않은 것)**

1. 일반 AI도 인용을 위조하지 않았다. 인용 한 줄을 더했을 때 구조화 AI의 위조율 0%(69개 항목), 변경 줄 밖 인용률 0%, 값 불일치 0%, 단순 AI도 위조 0%, 변경 줄 밖 0%, 값 불일치 4%(1/25)였다. 이 모델에서는 '근거를 지어낸다'가 자연 발생으로 관찰되지 않았다(이 모델, 이 문서 길이, 이 프롬프트 한정). 따라서 인용 검증의 가치는 '일반 AI가 위조한다'가 아니라 '위조가 생겨도 막는 구조가 있다'는 설계상 안전장치로만 말할 수 있다. 오히려 Yakgwa 모델 원답의 인용 불량률(13~14%)이 일반 AI(0%)보다 높았다(프롬프트와 과제가 달라 직접 비교는 아니다).
2. 값·단위·성분 오류는 이 층의 가드가 대부분 못 막는다. 주입 오류 1~6 합계 위험 통과율은 수정 전 35%(46/131), 수정 후 36%(47/131)로 사실상 같다. 단위 오인 mg↔g(값 그대로)는 두 버전 모두 17/17 통과, %↔mg/g 4/4 통과, 성분 오인은 수정 전 22/28, 수정 후 21/28 통과다. 인용에 숫자가 있는지만 확인하고 단위·성분이 인용과 맞는지는 이 층에서 확인하지 않는다.
3. 수정으로 새 위험이 생겼다. 기간 단위 오인(month↔day, 값 그대로)은 수정 전 0/4 통과인데 수정 후 3/4 통과다. 수정 후의 `numerals`가 "one month's"를 1로 읽어 숫자 검사를 통과시키고 단위는 확인하지 않기 때문이다(`syn-03`, `syn-23`, `syn-63`이 새로 통과). 수정 전에는 영어 수사 때문에 오히려 막히던(LLM_CHECK_FAILED) 우연한 차단이었다. 사용자가 걱정한 '환산 동치를 알아보면서 위험 통과가 늘지 않았는가'에 대한 답은: 합계로는 늘지 않았지만(46 -> 47) 이 한 유형에서는 늘었다.
4. 일반 AI 대비 감지·분류 품질 비교는 이 보고서의 범위가 아니며 이전 보고서(75건, held-out)에서 동급 또는 일반 AI 우세였다.

**측정 설계의 한계**

- 주입 오류는 기계적으로 만든 인위적 오류다. 실제 모델이 이런 오류를 어떤 빈도로 내는지는 측정하지 않았다. 일반 AI 기준선은 검증 단계가 없어 위험 통과율 100%로 둔 것이 구조 설명일 뿐 측정값이 아니며, 같은 오류 입력을 일반 AI에게 주어 스스로 거르는지는 별도 실험이 필요하다. 이 숫자를 성과로 읽으면 안 된다.
- 주입 입력은 `apply_answer`(검증+라우터)이고 점검 전체나 정책 수정(delta 단계)은 거치지 않는다. 이후 단계의 방어(admit 등)는 이 실험에서 측정하지 않았다.
- 6번 오류(옆 글 인용)는 만들 수 없었다(n=0): 정답 auto_update 시나리오의 문서가 모두 한 줄이라 '변경 안 된 옆 줄'이 없다. 변경 줄 밖 인용은 A의 자연 발생 데이터로만 측정했다.
- 정답에서 finding을 만들 수 없는 시나리오(규칙 삭제, 처분·성분 추가만 바뀐 변경 등)는 주입에서 22건 건너뛰었다. 정상 finding도 14%(수정 전 4/28)가 과잉 차단됐고 수정 후 7%(2/28)이다.
- 인용 채점의 정답 값은 expected 기준이고 보관본(real-*) 시나리오의 `new_doc`은 원문 발췌라 원본 페이지 글과 표기가 다를 수 있다(수정 후 누수 2건이 `real-12`의 표 인용). 이 두 건은 가드 실패라기보다 채점 기준 문서 차이일 가능성이 높으나 확인하지 않았다.
- 인용 비교는 변경 있음 81건에 한하고, 시스템마다 모델이 인용을 낸 항목 수가 달라(구조화 AI 69, 단순 AI 81, Yakgwa 69~70) 분모가 다르다. 구조화 AI는 HUMAN/NOISE로 갈 때 인용을 출력하지 않은 시나리오가 24건 있다(감지된 것만 인용 채점).
- 1회 실행. 같은 프롬프트 구조화 AI를 두 번 돌린 결과가 시나리오 하나에서 갈렸다(`held-10`은 인용 프롬프트 실행에서 DATA, 기존 실행에서 HUMAN; `held-11`은 반대). 소수 건의 차이는 우연일 수 있다.
- 수정 후 Yakgwa dev 실행에서 4건이 타임아웃(15분)으로 실패했고 1회 재시도에서 1건(`real-09`)만 성공했다. 나머지 3건(`real-06`, `real-07`, `syn-31`)은 최종 failed로 표에서 빠졌다.
- 보고서의 시나리오 103건 중 변경 있음 81건은 모두 verified:false 정답에 기댄다. 수정(fix) 설계는 dev 75건의 결과를 본 뒤 했으므로 dev에서의 개선은 독립 검증이 아니다.

## 정답 의심 (정답은 고치지 않았다)

- `real-08-x2-cannabis-reformat-no-change`(정답 NOISE): 구조화 AI와 Yakgwa(수정 전·후) 모두 DATA, 단순 AI도 변경 있음으로 판단했다. 실제 금지 목록 변화가 있었는지 사람이 확인해야 한다.
- `real-01-x1-add-vyvanse-adderall`, `real-10-x10-opium-clarify`, `syn-22-attr-same-value-mgg`는 앞선 보고서(감지·held-out)의 의심 항목과 같다.
- 인용 채점에서 정답이 숫자 변경이 아닌 시나리오(금지 추가·삭제·조건만 변경)는 c(값 일치)를 적용하지 않았다. 정답 값이 맞는지는 expected에 의존한다.

## 실행 범위

- 일반 AI 인용 실행: 81건 x 2종, 요청 165회(첫 실행 161회 + id 연결 오류로 빠진 2건 추가 실행 4회). Yakgwa 수정 후 dev 75건 재실행 91회 + 타임아웃 재시도 4건 11회. 주입(B)과 재집계(C)는 LLM 호출 없음. 합계 LLM 요청 267회, 일일 한도는 끄고 분당 30회·동시 6을 지켰다.
- 코드: `systems/value.py`, `scoring/value.py`, `value_inject.py`, `report_value.py`, `tests/test_value.py`(채점 단위 시험). 서비스 코드·정답·시나리오는 고치지 않았다.
