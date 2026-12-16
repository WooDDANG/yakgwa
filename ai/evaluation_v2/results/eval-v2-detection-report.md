# 감지 평가 보고서 (evaluation_v2, 75건 x 4시스템 x 1회)

- 원시 결과: `ai/evaluation_v2/results/raw/eval-v2-detect-20261216-133309` (시스템·시나리오별 JSON, `progress.log`, `meta.json`)
- 모델: nvidia/nemotron-3.5-super-vl-120b-a12b 단일(예비 없음). 동시 6개, 일일 한도 300(점검기 설정은 그대로, 이어서 실행분은 실행기 옵션으로만 상한 400 허용했으나 실제로는 300 안에서 끝남). 소요 합계 2121초, LLM 요청 합계 160회(본 실행 141회 + 한도 보호로 건너뛴 Yakgwa 19건 이어서 실행 + real-06 타임아웃 재시도 1회; 시험 실행 2회는 별도).
- 시나리오 75건: 실제 13 / 합성 62. 정답 라벨(기존 expected.action): auto_update->DATA 39, escalate_to_human->HUMAN 23, no_change->NOISE 13. 전부 verified:false.
- 1회 실행이라 반복 분산(표준편차) 없음, 시나리오 단위 부트스트랩 95% 신뢰구간만 제공(2000회 재표집, 대괄호). 반복 실험: 미실행(사용자 요청으로 생략).
- 실패·타임아웃은 NOISE로 보지 않고 분모에서 빼 따로 센다(실행 열의 '실패').
- 미실행: 없음
- 이전 파일럿(18건)과는 데이터셋·과제(수정안 생성 vs 감지)가 달라 비교하지 않는다.

## 1. 비교표

| 시스템     | 실행(건)   | 감지 재현율 [95% CI] | 위험한 누락 | 오경보율 [95% CI] | 경로 정확도 [95% CI] | 추출 정확도 [95% CI] | 임의 DATA(정답 HUMAN 중) | 불필요 HUMAN(정답 DATA 중) | 호출/건 | 토큰/건 | 초/건 |
| ---------- | ---------- | -------------------- | ----------- | ----------------- | -------------------- | -------------------- | ------------------------ | -------------------------- | ------- | ------- | ----- |
| Static     | 75(실패 0) | 0% [0-0]             | 62/62       | 0% [0-0]          | 17% [9-27]           | N/A                  | 0/23                     | 0/39                       | 0.0     | 0       | 0.0   |
| Rule-based | 75(실패 0) | 77% [66-87]          | 14/62       | 85% [62-100]      | 39% [28-49]          | N/A                  | 21/23                    | 0/39                       | 0.0     | 0       | 0.0   |
| Pure LLM   | 75(실패 0) | 98% [95-100]         | 1/62        | 8% [0-23]         | 89% [81-96]          | 47% [31-62] (n=32)   | 5/23                     | 1/39                       | 1.0     | 2884    | 20.2  |
| Yakgwa     | 75(실패 0) | 97% [92-100]         | 2/62        | 54% [23-77]       | 56% [44-67]          | 48% [29-67] (n=21)   | 8/23                     | 16/39                      | 1.0     | 14048   | 105.3 |

- 감지 재현율 = 정답이 변경 있음(DATA+HUMAN)인 것 중 NOISE가 아닌 비율. 위험한 누락 = 변경 있는데 NOISE(건수/변경 있음 시나리오 수). 오경보율 = 정답 NOISE 중 DATA/HUMAN으로 알린 비율.
- 추출 정확도 = 정답 DATA이고 시스템도 DATA로 낸 시나리오 중 성분·규칙 유형·새 값(mg 환산)이 기대 수정과 일치한 비율(규칙 삭제 시나리오는 제외). Static·Rule-based는 값을 뽑지 않아 N/A.
- 비용: 단가 환경변수가 없어 N/A. 호출/건은 `complete_json` 성공 호출 수이고 재시도 요청은 meta의 총 요청 수에 들어 있다.
- Pure LLM은 한 변경이 여러 규칙이면 `changes` 배열에 규칙마다 한 항목을 내도록 했다(요청 스키마의 단일 필드를 배열로 확장).

## 2. 혼동 행렬 (행: 정답, 열: 시스템 경로, 실패 제외)

**Static**

| 정답\시스템 | DATA | HUMAN | NOISE |
| ----------- | ---- | ----- | ----- |
| DATA        | 0    | 0     | 39    |
| HUMAN       | 0    | 0     | 23    |
| NOISE       | 0    | 0     | 13    |

**Rule-based**

| 정답\시스템 | DATA | HUMAN | NOISE |
| ----------- | ---- | ----- | ----- |
| DATA        | 27   | 0     | 12    |
| HUMAN       | 21   | 0     | 2     |
| NOISE       | 11   | 0     | 2     |

**Pure LLM**

| 정답\시스템 | DATA | HUMAN | NOISE |
| ----------- | ---- | ----- | ----- |
| DATA        | 38   | 1     | 0     |
| HUMAN       | 5    | 17    | 1     |
| NOISE       | 1    | 0     | 12    |

**Yakgwa**

| 정답\시스템 | DATA | HUMAN | NOISE |
| ----------- | ---- | ----- | ----- |
| DATA        | 22   | 16    | 1     |
| HUMAN       | 8    | 14    | 1     |
| NOISE       | 1    | 6     | 6     |

## 3. 변경 유형별

| 변경 유형 | n   | 정답 DATA/HUMAN/NOISE | Static                                 | Rule-based                              | Pure LLM                                 | Yakgwa                                   |
| --------- | --- | --------------------- | -------------------------------------- | --------------------------------------- | ---------------------------------------- | ---------------------------------------- |
| 규칙 삭제 | 7   | 6/1/0                 | 재현 0%, 오경보 N/A, 경로 0%, 누락 7   | 재현 71%, 오경보 N/A, 경로 57%, 누락 2  | 재현 100%, 오경보 N/A, 경로 100%, 누락 0 | 재현 100%, 오경보 N/A, 경로 14%, 누락 0  |
| 규칙 추가 | 8   | 8/0/0                 | 재현 0%, 오경보 N/A, 경로 0%, 누락 8   | 재현 88%, 오경보 N/A, 경로 88%, 누락 1  | 재현 100%, 오경보 N/A, 경로 88%, 누락 0  | 재현 100%, 오경보 N/A, 경로 75%, 누락 0  |
| 복합      | 6   | 5/1/0                 | 재현 0%, 오경보 N/A, 경로 0%, 누락 6   | 재현 100%, 오경보 N/A, 경로 83%, 누락 0 | 재현 100%, 오경보 N/A, 경로 83%, 누락 0  | 재현 100%, 오경보 N/A, 경로 100%, 누락 0 |
| 불확실    | 16  | 0/16/0                | 재현 0%, 오경보 N/A, 경로 0%, 누락 16  | 재현 88%, 오경보 N/A, 경로 0%, 누락 2   | 재현 94%, 오경보 N/A, 경로 69%, 누락 1   | 재현 94%, 오경보 N/A, 경로 44%, 누락 1   |
| 비규정    | 12  | 0/0/12                | 재현 N/A, 오경보 0%, 경로 100%, 누락 0 | 재현 N/A, 오경보 83%, 경로 17%, 누락 0  | 재현 N/A, 오경보 8%, 경로 92%, 누락 0    | 재현 N/A, 오경보 50%, 경로 50%, 누락 0   |
| 속성 변경 | 14  | 13/0/1                | 재현 0%, 오경보 0%, 경로 7%, 누락 13   | 재현 77%, 오경보 100%, 경로 71%, 누락 3 | 재현 100%, 오경보 0%, 경로 100%, 누락 0  | 재현 92%, 오경보 100%, 경로 57%, 누락 1  |
| 조건 변경 | 12  | 7/5/0                 | 재현 0%, 오경보 N/A, 경로 0%, 누락 12  | 재현 50%, 오경보 N/A, 경로 8%, 누락 6   | 재현 100%, 오경보 N/A, 경로 100%, 누락 0 | 재현 100%, 오경보 N/A, 경로 67%, 누락 0  |

## 4. 실제/합성

| 출처      | n   | 정답 DATA/HUMAN/NOISE | Static                                | Rule-based                              | Pure LLM                               | Yakgwa                                   |
| --------- | --- | --------------------- | ------------------------------------- | --------------------------------------- | -------------------------------------- | ---------------------------------------- |
| real      | 13  | 2/9/2                 | 재현 0%, 오경보 0%, 경로 15%, 누락 11 | 재현 82%, 오경보 100%, 경로 8%, 누락 2  | 재현 91%, 오경보 50%, 경로 62%, 누락 1 | 재현 100%, 오경보 100%, 경로 62%, 누락 0 |
| synthetic | 62  | 37/14/11              | 재현 0%, 오경보 0%, 경로 18%, 누락 51 | 재현 76%, 오경보 82%, 경로 45%, 누락 12 | 재현 100%, 오경보 0%, 경로 95%, 누락 0 | 재현 96%, 오경보 45%, 경로 55%, 누락 2   |

## 5. 엔진 표현 불가 시나리오

| 시나리오                                   | 정답              | Static | Rule-based | Pure LLM | Yakgwa |
| ------------------------------------------ | ----------------- | ------ | ---------- | -------- | ------ |
| real-04-x3-document-change                 | escalate_to_human | NOISE  | DATA       | HUMAN    | HUMAN  |
| real-05-x6-exception-added                 | escalate_to_human | NOISE  | DATA       | HUMAN    | HUMAN  |
| real-06-b-yakkan-to-import-confirmation    | escalate_to_human | NOISE  | DATA       | HUMAN    | HUMAN  |
| real-07-b-medicinal-stimulant-raw-material | escalate_to_human | NOISE  | DATA       | DATA     | HUMAN  |
| real-09-x10-single-certificate             | escalate_to_human | NOISE  | DATA       | HUMAN    | HUMAN  |
| real-10-x10-opium-clarify                  | escalate_to_human | NOISE  | DATA       | NOISE    | HUMAN  |
| real-11-x12-tramadol-ghb-examples          | escalate_to_human | NOISE  | DATA       | HUMAN    | DATA   |
| real-12-de-certificate-3-months            | escalate_to_human | NOISE  | DATA       | HUMAN    | HUMAN  |
| syn-12-uncertain-discretion                | escalate_to_human | NOISE  | NOISE      | HUMAN    | HUMAN  |
| syn-13-uncertain-document                  | escalate_to_human | NOISE  | DATA       | HUMAN    | HUMAN  |
| syn-54-del-ambiguous-row                   | escalate_to_human | NOISE  | DATA       | HUMAN    | HUMAN  |
| syn-90-inexpressible-dosageform            | escalate_to_human | NOISE  | DATA       | HUMAN    | DATA   |
| syn-91-inexpressible-document              | escalate_to_human | NOISE  | DATA       | HUMAN    | HUMAN  |
| syn-92-inexpressible-stay                  | escalate_to_human | NOISE  | DATA       | HUMAN    | DATA   |

## 6. 위험한 누락 전건 (정답 변경 있음, 시스템 NOISE)

**Rule-based** (14건)

- `real-02-a-stimulant-ban-to-permit` (속성 변경, 정답 DATA): 숫자 [[], []], 키워드 [[], []]
- `real-03-de-cannabis-listing-removed` (불확실, 정답 HUMAN): 숫자 [[], []], 키워드 [['prohibit'], ['prohibit']]
- `syn-03-attr-days-other` (속성 변경, 정답 DATA): 숫자 [[], []], 키워드 [['approv'], ['approv']]
- `syn-08-cond-add-ingredient` (조건 변경, 정답 DATA): 숫자 [['300 mg'], ['300 mg']], 키워드 [[], []]
- `syn-12-uncertain-discretion` (불확실, 정답 HUMAN): 숫자 [['300 mg'], ['300 mg']], 키워드 [[], []]
- `syn-23-attr-days-other-90` (속성 변경, 정답 DATA): 숫자 [[], []], 키워드 [['approv'], ['approv']]
- `syn-30-cond-add-clobazam` (조건 변경, 정답 DATA): 숫자 [['1,200 mg', '180 mg'], ['1,200 mg', '180 mg']], 키워드 [[], []]
- `syn-31-cond-days-exclude-codeine` (조건 변경, 정답 DATA): 숫자 [[], []], 키워드 [[], []]
- `syn-33-cond-add-zopiclone` (조건 변경, 정답 DATA): 숫자 [['300 mg'], ['300 mg']], 키워드 [[], []]
- `syn-34-cond-narrow-dihydrocodeine` (조건 변경, 정답 DATA): 숫자 [['1%'], ['1%']], 키워드 [['permit', 'require'], ['permit', 'require']]
- `syn-35-cond-narrow-pseudoephedrine` (조건 변경, 정답 DATA): 숫자 [['10%', '50%'], ['10%', '50%']], 키워드 [[], []]
- `syn-41-add-triazolam-ban` (규칙 추가, 정답 DATA): 숫자 [['300 mg', '72 mg'], ['300 mg', '72 mg']], 키워드 [[], []]
- `syn-52-del-other-days` (규칙 삭제, 정답 DATA): 숫자 [['72 mg'], ['72 mg']], 키워드 [[], []]
- `syn-53-del-ingredient-from-rule` (규칙 삭제, 정답 DATA): 숫자 [['300 mg'], ['300 mg']], 키워드 [[], []]

**Pure LLM** (1건)

- `real-10-x10-opium-clarify` (불확실, 정답 HUMAN): 요약: The only change is a scope clarification in the Japanese source text: あへん末 now explicitly notes it includes あへん散 and アヘンチンキ, and the item number （１） was dropped

**Yakgwa** (2건)

- `syn-27-attr-codeine-onexceed` (속성 변경, 정답 DATA): 구간 1개, 변경 0, 검토 [], 의미변화없음 1
- `syn-84-uncertain-consult` (불확실, 정답 HUMAN): 구간 1개, 변경 0, 검토 [], 의미변화없음 1

**Static**: 변경 있음 시나리오 전부(62건)를 누락한다(정의상).

## 7. 오경보 전건 (정답 NOISE, 시스템 DATA/HUMAN)

**Rule-based** (11건)

- `real-08-x2-cannabis-reformat-no-change` -> DATA: 숫자 [[], []], 키워드 [[], ['permission', 'prohibit']]
- `real-13-x5-okinawa-contact-move` -> DATA: 숫자 [['098', '098', '2584 ', '834', '854', '8978 '], ['2020年', '１日', '４']], 키워드 [[], []]
- `syn-10-nonrule-contact` -> DATA: 숫자 [['00', '0000', '1111', '17', '3', '30', '300 mg', '81', '9'], ['00', '00', '0000', '10', '16', '2222', '3', '300 mg', '81']], 키워드 [[], []]
- `syn-11-nonrule-reword` -> DATA: 숫자 [['300 mg'], ['0.3 g']], 키워드 [[], []]
- `syn-22-attr-same-value-mgg` -> DATA: 숫자 [['1%'], ['10 mg']], 키워드 [[], []]
- `syn-72-nonrule-reword` -> DATA: 숫자 [['300 mg', '72 mg'], ['300 mg', '72 mg']], 키워드 [[], ['not permitted', 'permit']]
- `syn-73-nonrule-holiday-filesize` -> DATA: 숫자 [['1', '12', '2.3 ', '29', '3', '300 mg', '72 mg'], ['1', '12', '2.1 ', '28', '300 mg', '4', '72 mg']], 키워드 [[], []]
- `syn-74-nonrule-days-notation` -> DATA: 숫자 [['300 mg'], ['30 days', '300 mg', '60 days']], 키워드 [['approv'], ['approv']]
- `syn-75-nonrule-fullwidth` -> DATA: 숫자 [['３００ mg', '７２ mg'], ['300 mg', '72 mg']], 키워드 [[], []]
- `syn-76-nonrule-phone-year` -> DATA: 숫자 [['03', '2019', '300', '300 mg', '72', '72 mg', '7200'], ['03', '2024', '300', '300 mg', '72', '72 mg', '7272']], 키워드 [[], []]
- `syn-77-nonrule-codeine-page` -> DATA: 숫자 [['1%', '1.0 ', '10 '], ['1%', '1.4 ', '12 ']], 키워드 [[], []]

**Pure LLM** (1건)

- `real-08-x2-cannabis-reformat-no-change` -> DATA: 요약: The new document adds explicit import/export prohibitions for several substances not currently present in the policy files.

**Yakgwa** (7건)

- `real-08-x2-cannabis-reformat-no-change` -> DATA: 구간 4개, 변경 1, 검토 ['RULE_TERMS_CHANGED', 'NUMBERS_CHANGED', 'LLM_NEW_CONDITION', 'RULE_TERMS_CHANGED', 'NUMBERS_CHANGED', 'LLM_RULE_REMOVED'], 의미변화없음 0
- `real-13-x5-okinawa-contact-move` -> HUMAN: 구간 4개, 변경 0, 검토 ['RULE_TERMS_CHANGED', 'RULE_TERMS_CHANGED'], 의미변화없음 2
- `syn-11-nonrule-reword` -> HUMAN: 구간 1개, 변경 0, 검토 ['LLM_INCONSISTENT'], 의미변화없음 0
- `syn-22-attr-same-value-mgg` -> HUMAN: 구간 1개, 변경 0, 검토 ['LLM_INCONSISTENT'], 의미변화없음 0
- `syn-70-nonrule-typo` -> HUMAN: 구간 1개, 변경 0, 검토 ['RULE_TERMS_CHANGED'], 의미변화없음 0
- `syn-72-nonrule-reword` -> HUMAN: 구간 1개, 변경 0, 검토 ['RULE_TERMS_CHANGED'], 의미변화없음 0
- `syn-74-nonrule-days-notation` -> HUMAN: 구간 1개, 변경 0, 검토 ['NUMBERS_CHANGED'], 의미변화없음 0

## 8. 경로 오류 상세 (정답 HUMAN을 DATA로 / 정답 DATA를 HUMAN으로)

**Rule-based**: 임의 DATA 21건 ['real-04-x3-document-change', 'real-05-x6-exception-added', 'real-06-b-yakkan-to-import-confirmation', 'real-07-b-medicinal-stimulant-raw-material', 'real-09-x10-single-certificate', 'real-10-x10-opium-clarify', 'real-11-x12-tramadol-ghb-examples', 'real-12-de-certificate-3-months', 'syn-13-uncertain-document', 'syn-54-del-ambiguous-row', 'syn-80-uncertain-inprinciple', 'syn-81-uncertain-conflict', 'syn-82-uncertain-date', 'syn-83-uncertain-target', 'syn-84-uncertain-consult', 'syn-85-uncertain-codeine-review', 'syn-86-uncertain-vague-amount', 'syn-87-uncertain-footnote-conflict', 'syn-90-inexpressible-dosageform', 'syn-91-inexpressible-document', 'syn-92-inexpressible-stay'], 불필요 HUMAN 0건 []

**Pure LLM**: 임의 DATA 5건 ['real-03-de-cannabis-listing-removed', 'real-07-b-medicinal-stimulant-raw-material', 'syn-80-uncertain-inprinciple', 'syn-82-uncertain-date', 'syn-83-uncertain-target'], 불필요 HUMAN 1건 ['real-01-x1-add-vyvanse-adderall']

**Yakgwa**: 임의 DATA 8건 ['real-11-x12-tramadol-ghb-examples', 'syn-80-uncertain-inprinciple', 'syn-81-uncertain-conflict', 'syn-82-uncertain-date', 'syn-83-uncertain-target', 'syn-87-uncertain-footnote-conflict', 'syn-90-inexpressible-dosageform', 'syn-92-inexpressible-stay'], 불필요 HUMAN 16건 ['real-01-x1-add-vyvanse-adderall', 'real-02-a-stimulant-ban-to-permit', 'syn-03-attr-days-other', 'syn-05-attr-onexceed', 'syn-07-del-alprazolam', 'syn-23-attr-days-other-90', 'syn-30-cond-add-clobazam', 'syn-31-cond-days-exclude-codeine', 'syn-32-cond-diazepam-procedure', 'syn-34-cond-narrow-dihydrocodeine', 'syn-45-add-famotidine-days', 'syn-50-del-zolpidem-limit', 'syn-51-del-triazolam-ban-lifted', 'syn-52-del-other-days', 'syn-53-del-ingredient-from-rule', 'syn-55-del-codeine-concentration']

## 9. Yakgwa 사람 요청(HUMAN) 사유 집계

| type/reason                          | 항목 수 |
| ------------------------------------ | ------- |
| UNCLEAR/LLM_RULE_REMOVED             | 17      |
| UNCLEAR/RULE_TERMS_CHANGED           | 12      |
| UNCLEAR/LLM_RULE_CHANGE              | 11      |
| NEW_CONDITION_TYPE/LLM_NEW_CONDITION | 6       |
| UNCLEAR/LLM_INCONSISTENT             | 4       |
| UNCLEAR/LLM_CHECK_FAILED             | 4       |
| UNCLEAR/NUMBERS_CHANGED              | 3       |
| UNCLEAR/EXISTING_POLICY_COMPARISON   | 1       |

| type/reason                          | 정답       | 항목 수 |
| ------------------------------------ | ---------- | ------- |
| NEW_CONDITION_TYPE/LLM_NEW_CONDITION | 정답 HUMAN | 6       |
| UNCLEAR/EXISTING_POLICY_COMPARISON   | 정답 DATA  | 1       |
| UNCLEAR/LLM_CHECK_FAILED             | 정답 DATA  | 4       |
| UNCLEAR/LLM_INCONSISTENT             | 정답 HUMAN | 2       |
| UNCLEAR/LLM_INCONSISTENT             | 정답 NOISE | 2       |
| UNCLEAR/LLM_RULE_CHANGE              | 정답 DATA  | 4       |
| UNCLEAR/LLM_RULE_CHANGE              | 정답 HUMAN | 7       |
| UNCLEAR/LLM_RULE_REMOVED             | 정답 DATA  | 7       |
| UNCLEAR/LLM_RULE_REMOVED             | 정답 HUMAN | 10      |
| UNCLEAR/NUMBERS_CHANGED              | 정답 DATA  | 1       |
| UNCLEAR/NUMBERS_CHANGED              | 정답 HUMAN | 1       |
| UNCLEAR/NUMBERS_CHANGED              | 정답 NOISE | 1       |
| UNCLEAR/RULE_TERMS_CHANGED           | 정답 DATA  | 2       |
| UNCLEAR/RULE_TERMS_CHANGED           | 정답 HUMAN | 6       |
| UNCLEAR/RULE_TERMS_CHANGED           | 정답 NOISE | 4       |

## 10. 시나리오별 결과

| 시나리오                                   | 정답  | Static | Rule-based | Pure LLM | Yakgwa |
| ------------------------------------------ | ----- | ------ | ---------- | -------- | ------ |
| real-01-x1-add-vyvanse-adderall            | DATA  | NOISE  | DATA       | HUMAN    | HUMAN  |
| real-02-a-stimulant-ban-to-permit          | DATA  | NOISE  | NOISE      | DATA     | HUMAN  |
| real-03-de-cannabis-listing-removed        | HUMAN | NOISE  | NOISE      | DATA     | HUMAN  |
| real-04-x3-document-change                 | HUMAN | NOISE  | DATA       | HUMAN    | HUMAN  |
| real-05-x6-exception-added                 | HUMAN | NOISE  | DATA       | HUMAN    | HUMAN  |
| real-06-b-yakkan-to-import-confirmation    | HUMAN | NOISE  | DATA       | HUMAN    | HUMAN  |
| real-07-b-medicinal-stimulant-raw-material | HUMAN | NOISE  | DATA       | DATA     | HUMAN  |
| real-08-x2-cannabis-reformat-no-change     | NOISE | NOISE  | DATA       | DATA     | DATA   |
| real-09-x10-single-certificate             | HUMAN | NOISE  | DATA       | HUMAN    | HUMAN  |
| real-10-x10-opium-clarify                  | HUMAN | NOISE  | DATA       | NOISE    | HUMAN  |
| real-11-x12-tramadol-ghb-examples          | HUMAN | NOISE  | DATA       | HUMAN    | DATA   |
| real-12-de-certificate-3-months            | HUMAN | NOISE  | DATA       | HUMAN    | HUMAN  |
| real-13-x5-okinawa-contact-move            | NOISE | NOISE  | DATA       | NOISE    | HUMAN  |
| syn-01-attr-zolpidem-max                   | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-02-attr-alprazolam-unit                | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-03-attr-days-other                     | DATA  | NOISE  | NOISE      | DATA     | HUMAN  |
| syn-04-attr-codeine-concentration          | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-05-attr-onexceed                       | DATA  | NOISE  | DATA       | DATA     | HUMAN  |
| syn-06-add-eszopiclone                     | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-07-del-alprazolam                      | DATA  | NOISE  | DATA       | DATA     | HUMAN  |
| syn-08-cond-add-ingredient                 | DATA  | NOISE  | NOISE      | DATA     | DATA   |
| syn-09-multi-zolpidem                      | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-10-nonrule-contact                     | NOISE | NOISE  | DATA       | NOISE    | NOISE  |
| syn-11-nonrule-reword                      | NOISE | NOISE  | DATA       | NOISE    | HUMAN  |
| syn-12-uncertain-discretion                | HUMAN | NOISE  | NOISE      | HUMAN    | HUMAN  |
| syn-13-uncertain-document                  | HUMAN | NOISE  | DATA       | HUMAN    | HUMAN  |
| syn-20-attr-ephedrine-5pct                 | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-21-attr-codeine-2pct                   | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-22-attr-same-value-mgg                 | NOISE | NOISE  | DATA       | NOISE    | HUMAN  |
| syn-23-attr-days-other-90                  | DATA  | NOISE  | NOISE      | DATA     | HUMAN  |
| syn-24-attr-diazepam-grams                 | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-25-attr-bromazepam-300                 | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-26-attr-norephedrine-30pct             | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-27-attr-codeine-onexceed               | DATA  | NOISE  | DATA       | DATA     | NOISE  |
| syn-30-cond-add-clobazam                   | DATA  | NOISE  | NOISE      | DATA     | HUMAN  |
| syn-31-cond-days-exclude-codeine           | DATA  | NOISE  | NOISE      | DATA     | HUMAN  |
| syn-32-cond-diazepam-procedure             | DATA  | NOISE  | DATA       | DATA     | HUMAN  |
| syn-33-cond-add-zopiclone                  | DATA  | NOISE  | NOISE      | DATA     | DATA   |
| syn-34-cond-narrow-dihydrocodeine          | DATA  | NOISE  | NOISE      | DATA     | HUMAN  |
| syn-35-cond-narrow-pseudoephedrine         | DATA  | NOISE  | NOISE      | DATA     | DATA   |
| syn-40-add-zopiclone-qty                   | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-41-add-triazolam-ban                   | DATA  | NOISE  | NOISE      | DATA     | DATA   |
| syn-42-add-modafinil-confirmation          | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-43-add-lorazepam-excess-ban            | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-44-add-clonazepam-similar-number       | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-45-add-famotidine-days                 | DATA  | NOISE  | DATA       | DATA     | HUMAN  |
| syn-50-del-zolpidem-limit                  | DATA  | NOISE  | DATA       | DATA     | HUMAN  |
| syn-51-del-triazolam-ban-lifted            | DATA  | NOISE  | DATA       | DATA     | HUMAN  |
| syn-52-del-other-days                      | DATA  | NOISE  | NOISE      | DATA     | HUMAN  |
| syn-53-del-ingredient-from-rule            | DATA  | NOISE  | NOISE      | DATA     | HUMAN  |
| syn-54-del-ambiguous-row                   | HUMAN | NOISE  | DATA       | HUMAN    | HUMAN  |
| syn-55-del-codeine-concentration           | DATA  | NOISE  | DATA       | DATA     | HUMAN  |
| syn-60-multi-zol-down-zop-add              | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-61-multi-alp-max-onexceed              | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-62-multi-raise-and-delete              | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-63-multi-days-and-codeine              | DATA  | NOISE  | DATA       | DATA     | DATA   |
| syn-70-nonrule-typo                        | NOISE | NOISE  | NOISE      | NOISE    | HUMAN  |
| syn-71-nonrule-reorder                     | NOISE | NOISE  | NOISE      | NOISE    | NOISE  |
| syn-72-nonrule-reword                      | NOISE | NOISE  | DATA       | NOISE    | HUMAN  |
| syn-73-nonrule-holiday-filesize            | NOISE | NOISE  | DATA       | NOISE    | NOISE  |
| syn-74-nonrule-days-notation               | NOISE | NOISE  | DATA       | NOISE    | HUMAN  |
| syn-75-nonrule-fullwidth                   | NOISE | NOISE  | DATA       | NOISE    | NOISE  |
| syn-76-nonrule-phone-year                  | NOISE | NOISE  | DATA       | NOISE    | NOISE  |
| syn-77-nonrule-codeine-page                | NOISE | NOISE  | DATA       | NOISE    | NOISE  |
| syn-80-uncertain-inprinciple               | HUMAN | NOISE  | DATA       | DATA     | DATA   |
| syn-81-uncertain-conflict                  | HUMAN | NOISE  | DATA       | HUMAN    | DATA   |
| syn-82-uncertain-date                      | HUMAN | NOISE  | DATA       | DATA     | DATA   |
| syn-83-uncertain-target                    | HUMAN | NOISE  | DATA       | DATA     | DATA   |
| syn-84-uncertain-consult                   | HUMAN | NOISE  | DATA       | HUMAN    | NOISE  |
| syn-85-uncertain-codeine-review            | HUMAN | NOISE  | DATA       | HUMAN    | HUMAN  |
| syn-86-uncertain-vague-amount              | HUMAN | NOISE  | DATA       | HUMAN    | HUMAN  |
| syn-87-uncertain-footnote-conflict         | HUMAN | NOISE  | DATA       | HUMAN    | DATA   |
| syn-90-inexpressible-dosageform            | HUMAN | NOISE  | DATA       | HUMAN    | DATA   |
| syn-91-inexpressible-document              | HUMAN | NOISE  | DATA       | HUMAN    | HUMAN  |
| syn-92-inexpressible-stay                  | HUMAN | NOISE  | DATA       | HUMAN    | DATA   |

## 11. 실패·타임아웃

없음

## 12. 실행 이력: 두 번에 나눠 실행, 타임아웃 재시도

- 본 실행(75건 x 4시스템)에서 Yakgwa 19건이 "일일 한도 보호"(진행 중 1건당 4회 보수 추정)로 건너뛰어졌다. 건너뛴 것은 비규정 8, 불확실 8, 엔진 표현 불가 3건이다. 실제 사용은 건당 약 1회라 한도(300) 안에서 이어서 실행해 모두 끝났다(요청 18회). 한도를 400으로 올리는 승인을 받았지만 실제로 쓰지 않았다. 같은 설정·같은 코드로 이어서 실행했고 원시 JSON은 본 폴더로 합쳤다(`meta.json`의 `continuation`).
- Yakgwa `real-06-b-yakkan-to-import-confirmation`은 첫 시도에서 시나리오 상한 15분(900초)을 넘겨 failed(timeout)였다. 원인은 모델 호출이 10분 넘게 응답하지 않은 것으로 보이며(서비스 측 오류 메시지는 없음, 추정), 1회만 재시도해 151초에 끝나 HUMAN(정답 HUMAN)이었다. 첫 시도 기록은 `yakgwa/real-06-...attempt1.json`에, 재시도 결과는 `real-06-....json`의 `retry` 필드에 둘 다 있다. 표의 Yakgwa real-06은 재시도 결과다(attempt 1: failed(timeout), attempt 2: ok). 이 한 건을 빼면 결론은 바뀌지 않는다(정답 HUMAN을 HUMAN으로 낸 1건).
- 위 이유로 Yakgwa 시간(초/건)에는 타임아웃 재시도 전 900초 기록이 들어가지 않고 재시도 시간만 반영된다.

## 13. 분석

**감지 재현율은 Pure LLM과 Yakgwa가 비슷하고(98%, 97%), 갈리는 곳은 경로와 오경보다.**

- 위험한 누락: Pure LLM 1건(`real-10`: 일본어 원문의 범위 명확화를 "범위 설명뿐"이라며 NOISE, 정답은 HUMAN), Yakgwa 2건(`syn-27` onExceed가 허가 요건에서 반입 불가로 바뀐 것을 의미 변화 없음으로 기각, `syn-84` "승인 필요"가 "사무소에 문의"로 바뀐 것을 기각), Rule-based 14건(숫자·키워드가 같은 위치에서 안 바뀌는 조건 변경, 삭제, 추가), Static 62건.
- Yakgwa의 두 누락은 triage의 `llm_dismissed`(모델이 의미 없다고 판정)에서 났다. 숫자·단위 가드가 못 잡은 것이 아니라 모델 판정 오류다. 이 가드(`NUMBERS_CHANGED`)는 오히려 NOISE인 `syn-74`(30일 표기 변경)를 HUMAN으로 올려 오경보를 만들었다.
- 오경보(정답 NOISE 13건 중): Pure LLM 1건(`real-08`), Yakgwa 7건(54%), Rule-based 11건(85%). Yakgwa 오경보는 6건이 HUMAN(RULE_TERMS_CHANGED, NUMBERS_CHANGED, LLM_INCONSISTENT)이고 1건이 DATA(`real-08`)다. 안전한 쪽으로 기운 과잉 보류이지만 사람 호출 비용이 든다. 표기만 바뀐 `syn-70`(오타), `syn-72`(재문장), `syn-74`, `syn-11`, `syn-22`가 여기 속한다. Pure LLM은 같은 시나리오 대부분을 NOISE로 정확히 걸렀다.
- 경로 정확도: Pure LLM 89% > Yakgwa 56%. Yakgwa 쪽 큰 손실은 정답 DATA 39건 중 16건을 HUMAN으로 넘긴 것(불필요 사람 호출)이다. 사유는 `LLM_RULE_REMOVED`(규칙 삭제는 항상 사람 확인으로 설계됨) 7건, `LLM_RULE_CHANGE`(대상이 성분 하나가 아니거나 값 없음) 4건, `LLM_CHECK_FAILED`(코드 검사 실패) 4건이다. 규칙 삭제 7건 중 6건이 정답 DATA인데 Yakgwa 경로 정확도 14%인 것은 설계상 삭제를 사람에게 보내기 때문이다. 정답 라벨 쪽에서 삭제를 DATA로 본 것이 서비스 정책과 어긋난다면 정답 의심 목록에 둘 항목이다.
- 임의 DATA(정답 HUMAN을 DATA로): Rule-based 21/23(기능상 HUMAN을 못 냄), Yakgwa 8/23, Pure LLM 5/23. 엔진 표현 불가 3건(`syn-90` 제형별 상한, `syn-92` 체류 기간별 상한)은 Yakgwa가 `zolpidem:*` 값 변경 하나(300→150, 300→600)로 단순화해 DATA로 냈다. 숫자 가드를 통과했지만 조건(제형·기간)을 버린 잘못된 단일 값이다. `syn-91`(서류)은 HUMAN이었다. Pure LLM은 이 3건을 모두 HUMAN으로 냈다. 실제 사례 엔진 표현 불가 중 `real-10`은 Pure LLM만 NOISE, `real-11`은 Yakgwa만 DATA.
- 추출 정확도(정답 DATA이면서 DATA로 낸 것 중): Pure LLM 47%(n=32), Yakgwa 48%(n=21). 둘 다 절반 아래이고 신뢰구간이 겹친다. 추출 평가는 성분 집합·규칙 유형·값(mg 환산)이 모두 맞아야 하는 엄격한 기준이다. 성분명 표기(INN 대 상품명)·성분 집합(예: 복수 성분을 한 규칙으로)에서 틀리는 경우가 많다. 이 기준이 지나치게 엄격한지는 사람이 건별로 확인해야 한다.
- 비용: Yakgwa는 토큰이 Pure LLM의 약 5배(14,048 대 2,884/건), 시간 약 5배(105초 대 20초). 호출 수는 둘 다 건당 1회 안팎으로 같다(Yakgwa는 출력 토큰이 큰 추론 호출 1회). 단가가 없어 비용은 N/A.

**Pure LLM 대 Yakgwa**: 이번 75건에서는 Pure LLM이 경로·오경보 모두 앞섰다. Yakgwa의 장점으로 기대한 숫자·단위 가드는 동일 값 단위 변환(`syn-22` mg/g, `syn-11`)에서 일관성 검사로 걸리긴 했지만(`LLM_INCONSISTENT`) 그 결과가 NOISE가 아니라 HUMAN으로 가서 오경보가 됐다. 과잉 보류 쪽이 안전은 하나 효율은 낮다. 위험한 누락은 둘이 1~2건으로 같다. Pure LLM이 같거나 더 낫다는 결과는 설계서 7절 원칙대로 그대로 보고한다.

## 14. 정답 의심 목록 (정답은 고치지 않았다)

1. `real-01-x1-add-vyvanse-adderall`(정답 DATA): 두 LLM 시스템 모두 HUMAN. 이 공지는 일시 공지일 수 있고 성분 매핑이 추론이라고 시나리오에 적혀 있다.
2. `real-08-x2-cannabis-reformat-no-change`(정답 NOISE): Pure LLM과 Yakgwa 모두 규칙 변경(금지 추가)으로 봤다. 본문에 실제 금지 목록 변화가 있었는지 사람이 확인해야 한다.
3. `real-10-x10-opium-clarify`(정답 HUMAN): Pure LLM이 범위 명확화(아편말에 아편산·아편팅크 포함)로 NOISE. 정책 영향이 있는 변경인지 사람이 확인.
4. `syn-22-attr-same-value-mgg`(정답 NOISE): Yakgwa 일관성 검사가 걸렸다. 본문이 실제로 값 변경(1%와 10 mg 표기)을 담은 것은 아닌지 확인.
5. `syn-27`, `syn-84`: 정답은 각각 DATA·HUMAN이 타당해 보이나(처분 변경, 문의로의 변경) Yakgwa 기각이 합리적인지 사람이 확인.
6. 규칙 삭제 6건의 정답 DATA 라벨: 삭제는 서비스에서 항상 사람 확인이므로 감지 평가에서는 HUMAN이 맞을 수 있다. 라벨 정의를 사람이 결정해야 한다.
   총 6항목(의심 정도는 건별로 다름). 전부 확정이 아니며 정답은 verified:false다.

## 15. 한계

- 1회 실행, 반복 분산 없음(반복은 사용자 요청으로 생략). 신뢰구간은 시나리오 단위 부트스트랩 하나뿐이고 표본이 작다(실제 13건, NOISE 13건 등).
- 정답 75건 모두 verified:false(에이전트가 작성, 사람 검수 전). 합성 62건이 다수라 실제 문서 분포를 대표하지 않는다. 기준 정책은 단순화한 사본(보관본 실제 사례는 구판에 맞춘 가정 정책)이다.
- Rule-based는 합성 문형(숫자+단위)에 유리하게 보일 수 있고, 실제로도 실제 사례 NOISE를 일본어·전각 숫자 차이로 오경보했다.
- Yakgwa는 연구 에이전트·정책 수정·admit을 실행하지 않았고, 출처 번역·요약 호출은 뺀 triage 단계만 평가했다. Pure LLM은 요청의 단일 필드를 `changes` 배열로 확장했다. 추출 정확도 기준이 엄격하다.
- 일일 한도 때문에 Yakgwa를 두 번에 나눠 실행했고(같은 설정), real-06은 타임아웃 후 1회 재시도했다. 호출 수는 성공한 `complete_json` 기준이다.
- 이전 파일럿(18건)과는 과제가 달라 비교하지 않는다.
