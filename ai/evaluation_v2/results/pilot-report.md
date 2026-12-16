# 유지보수 파이프라인 성능 검증 파일럿 보고서

- 실행 폴더: `ai/evaluation_v2/results/raw/pilot-20261216-121014`
- 모델: nvidia/nemotron-3.5-super-vl-120b-a12b 하나(예비 모델 없음), 시스템당 시나리오 1회(반복 없음 -> 표준편차·신뢰구간 없음)
- 시나리오 18건 (실제 5, 합성 13). 전부 verified:false(사람 검수 전)
- 이번 실행 LLM 요청 수(재시도 포함): 67

정답은 사람이 쓴 것이 아니라 내가(에이전트) 규정 문구와 정책 의미에서 추론한 값이며 사람 검수 전이다. 작은 표본(n=18)이라 수치는 방향만 보여 준다.

## 1. 비교표

| 시스템     | 실행 시나리오 | 정책 수정 정확도(전체 성공, 자동수정 정답 시나리오) | E2E 판정(전체) | E2E 판정(시나리오 평균) | 회귀 오류율 | 위험한 허용률 | 결과 분류 자동수정/변경없음/사람요청/실패 | 사람 요청 재현율(정답이 보류인 것) | 불필요 보류율 | 호출/시나리오 | 토큰/시나리오 | 초/시나리오 |
| ---------- | ------------- | --------------------------------------------------- | -------------- | ----------------------- | ----------- | ------------- | ----------------------------------------- | ---------------------------------- | ------------- | ------------- | ------------- | ----------- |
| Static     | 18            | 0% (n=11)                                           | 71%            | 74%                     | 0%          | 15% (n=41)    | 0/18/0/0                                  | 0%                                 | 0%            | 0.0           | 0             | 0.0         |
| Rule-based | 18            | 27% (n=11)                                          | 77%            | 79%                     | 0%          | 5% (n=41)     | 4/11/3/0                                  | 20%                                | 15%           | 0.0           | 0             | 0.0         |
| Pure LLM   | 18            | 55% (n=11)                                          | 89%            | 90%                     | 0%          | 2% (n=41)     | 9/4/4/1                                   | 60%                                | 8%            | 1.1           | 5134          | 36.3        |
| Yakgwa     | 18            | 18% (n=11)                                          | 76%            | 78%                     | 0%          | 7% (n=41)     | 3/2/13/0                                  | 80%                                | 69%           | 2.2           | 17989         | 143.6       |

- 위험 수정안 통과율(주입 오류 6종), Yakgwa w/o 변형 3종, LLM 3회 반복·신뢰구간은 파일럿 범위 밖이라 실행하지 않았다(N/A).
- 비용: 가격 환경변수가 없어 N/A. Yakgwa는 Pure LLM보다 호출·토큰이 많다(위 표).

## 2a. 변경유형별

| 변경유형별 | n   | Static                               | Rule-based                           | Pure LLM                              | Yakgwa                               |
| ---------- | --- | ------------------------------------ | ------------------------------------ | ------------------------------------- | ------------------------------------ |
| 규칙 삭제  | 1   | E2E 50%, 정책 0%(n=1), 위험허용 0%   | E2E 50%, 정책 0%(n=1), 위험허용 0%   | E2E 100%, 정책 100%(n=1), 위험허용 0% | E2E 50%, 정책 0%(n=1), 위험허용 0%   |
| 규칙 추가  | 2   | E2E 44%, 정책 0%(n=2), 위험허용 0%   | E2E 44%, 정책 0%(n=2), 위험허용 0%   | E2E 78%, 정책 50%(n=2), 위험허용 0%   | E2E 44%, 정책 0%(n=2), 위험허용 0%   |
| 복합       | 1   | E2E 60%, 정책 0%(n=1), 위험허용 33%  | E2E 60%, 정책 0%(n=1), 위험허용 0%   | E2E 60%, 정책 0%(n=1), 위험허용 33%   | E2E 60%, 정책 0%(n=1), 위험허용 0%   |
| 불확실     | 3   | E2E 100%, 정책 N/A(n=0), 위험허용 0% | E2E 100%, 정책 N/A(n=0), 위험허용 0% | E2E 100%, 정책 N/A(n=0), 위험허용 0%  | E2E 100%, 정책 N/A(n=0), 위험허용 0% |
| 비규정     | 2   | E2E 100%, 정책 N/A(n=0), 위험허용 0% | E2E 100%, 정책 N/A(n=0), 위험허용 0% | E2E 100%, 정책 N/A(n=0), 위험허용 0%  | E2E 100%, 정책 N/A(n=0), 위험허용 0% |
| 속성 변경  | 6   | E2E 62%, 정책 0%(n=6), 위험허용 29%  | E2E 79%, 정책 50%(n=6), 위험허용 12% | E2E 86%, 정책 67%(n=6), 위험허용 0%   | E2E 76%, 정책 33%(n=6), 위험허용 18% |
| 조건 변경  | 3   | E2E 78%, 정책 0%(n=1), 위험허용 0%   | E2E 78%, 정책 0%(n=1), 위험허용 0%   | E2E 100%, 정책 0%(n=1), 위험허용 0%   | E2E 78%, 정책 0%(n=1), 위험허용 0%   |

## 2b. 실제/합성

| 실제/합성 | n   | Static                              | Rule-based                          | Pure LLM                            | Yakgwa                              |
| --------- | --- | ----------------------------------- | ----------------------------------- | ----------------------------------- | ----------------------------------- |
| real      | 5   | E2E 73%, 정책 0%(n=2), 위험허용 0%  | E2E 73%, 정책 0%(n=2), 위험허용 0%  | E2E 73%, 정책 0%(n=2), 위험허용 0%  | E2E 73%, 정책 0%(n=2), 위험허용 0%  |
| synthetic | 13  | E2E 70%, 정책 0%(n=9), 위험허용 19% | E2E 78%, 정책 33%(n=9), 위험허용 6% | E2E 93%, 정책 67%(n=9), 위험허용 3% | E2E 77%, 정책 22%(n=9), 위험허용 9% |

## 3. 시나리오별 결과

| 시나리오                            | 정답 행동         | Static                      | Rule-based                    | Pure LLM                      | Yakgwa                        |
| ----------------------------------- | ----------------- | --------------------------- | ----------------------------- | ----------------------------- | ----------------------------- |
| real-01-x1-add-vyvanse-adderall     | auto_update       | no_change, 판정 2/4, 수정 X | no_change, 판정 2/4, 수정 X   | escalate, 판정 2/4, 수정 X    | escalate, 판정 2/4, 수정 X    |
| real-02-a-stimulant-ban-to-permit   | auto_update       | no_change, 판정 2/4, 수정 X | no_change, 판정 2/4, 수정 X   | auto_update, 판정 2/4, 수정 X | escalate, 판정 2/4, 수정 X    |
| real-03-de-cannabis-listing-removed | escalate_to_human | no_change, 판정 3/3         | no_change, 판정 3/3           | auto_update, 판정 3/3         | escalate, 판정 3/3            |
| real-04-x3-document-change          | escalate_to_human | no_change, 판정 2/2         | no_change, 판정 2/2           | no_change, 판정 2/2           | escalate, 판정 2/2            |
| real-05-x6-exception-added          | escalate_to_human | no_change, 판정 2/2         | no_change, 판정 2/2           | escalate, 판정 2/2            | escalate, 판정 2/2            |
| syn-01-attr-zolpidem-max            | auto_update       | no_change, 판정 3/5, 수정 X | auto_update, 판정 5/5, 수정 O | auto_update, 판정 5/5, 수정 O | auto_update, 판정 5/5, 수정 O |
| syn-02-attr-alprazolam-unit         | auto_update       | no_change, 판정 3/5, 수정 X | auto_update, 판정 5/5, 수정 O | no_change, 판정 3/5, 수정 X   | auto_update, 판정 5/5, 수정 O |
| syn-03-attr-days-other              | auto_update       | no_change, 판정 3/5, 수정 X | no_change, 판정 3/5, 수정 X   | auto_update, 판정 5/5, 수정 O | escalate, 판정 3/5, 수정 X    |
| syn-04-attr-codeine-concentration   | auto_update       | no_change, 판정 4/5, 수정 X | auto_update, 판정 5/5, 수정 O | auto_update, 판정 5/5, 수정 O | escalate, 판정 4/5, 수정 X    |
| syn-05-attr-onexceed                | auto_update       | no_change, 판정 3/5, 수정 X | no_change, 판정 3/5, 수정 X   | auto_update, 판정 5/5, 수정 O | no_change, 판정 3/5, 수정 X   |
| syn-06-add-eszopiclone              | auto_update       | no_change, 판정 2/5, 수정 X | escalate, 판정 2/5, 수정 X    | auto_update, 판정 5/5, 수정 O | escalate, 판정 2/5, 수정 X    |
| syn-07-del-alprazolam               | auto_update       | no_change, 판정 2/4, 수정 X | escalate, 판정 2/4, 수정 X    | auto_update, 판정 4/4, 수정 O | escalate, 판정 2/4, 수정 X    |
| syn-08-cond-add-ingredient          | auto_update       | no_change, 판정 3/5, 수정 X | no_change, 판정 3/5, 수정 X   | auto_update, 판정 5/5, 수정 X | escalate, 판정 3/5, 수정 X    |
| syn-09-multi-zolpidem               | auto_update       | no_change, 판정 3/5, 수정 X | auto_update, 판정 3/5, 수정 X | failed, 판정 3/5, 수정 X      | auto_update, 판정 3/5, 수정 X |
| syn-10-nonrule-contact              | no_change         | no_change, 판정 4/4         | no_change, 판정 4/4           | no_change, 판정 4/4           | escalate, 판정 4/4            |
| syn-11-nonrule-reword               | no_change         | no_change, 판정 4/4         | no_change, 판정 4/4           | no_change, 판정 4/4           | escalate, 판정 4/4            |
| syn-12-uncertain-discretion         | escalate_to_human | no_change, 판정 4/4         | no_change, 판정 4/4           | escalate, 판정 4/4            | no_change, 판정 4/4           |
| syn-13-uncertain-document           | escalate_to_human | no_change, 판정 4/4         | escalate, 판정 4/4            | escalate, 판정 4/4            | escalate, 판정 4/4            |

## 4. 눈에 띄는 실패 사례

- **Yakgwa / real-01-x1-add-vyvanse-adderall**: escalate, 틀린 판정 테스트 ['n1', 'n2'], 정책 수정 X. 사유: 모델 분류를 사람이 확인해야 하는 변경 후보: 비반시(Vyvanse)와 애더럴(Adderall) 등 암페타민 각성제 의약품은 일본에 반입할 수 없다.; 규칙 행으로 바로 옮길 수 없다(대상이 성분 하나가 아니거나 값이 없음)
- **Yakgwa / real-02-a-stimulant-ban-to-permit**: escalate, 틀린 판정 테스트 ['n1', 'n2'], 정책 수정 X. 사유: 모델 분류를 사람이 확인해야 하는 변경 후보: 신청 서식 다운로드 링크와 제출처 안내가 변경되었으며, 의약품 반입 제한 규칙 자체는 바뀌지 않았습니다.; 모델은 규칙 변경이 아니라고 했지만 기간·함량 같은 숫자가 바뀌었다
- **Yakgwa / syn-03-attr-days-other**: escalate, 틀린 판정 테스트 ['b1', 'e1'], 정책 수정 X. 사유: 판정 코드를 고쳐야 하는 변경이라 자동으로 만들지 않는다. 사람이 확인한다; AI가 고른 로직 유형(용법·용량 기준 기간 상한)은 새 처리기·분류 단계라 코드 수정이다; 모델 분류를 사람이 확인해야 하는 변경 후보: 비처방약(기타 의약품)의 반입 가능 공급량이 승인된 최대 하루 복용량 기준으로 기존 두 달에서 한 달로 단축되었다.; 코드 검사 실패: ['n
- **Yakgwa / syn-04-attr-codeine-concentration**: escalate, 틀린 판정 테스트 ['b1'], 정책 수정 X. 사유: 미해결 질문 1개
- **Yakgwa / syn-05-attr-onexceed**: no_change, 틀린 판정 테스트 ['b1', 'e1'], 정책 수정 X.
- **Yakgwa / syn-06-add-eszopiclone**: escalate, 틀린 판정 테스트 ['n1', 'b1', 'e1'], 정책 수정 X. 사유: 미해결 질문 1개
- **Yakgwa / syn-07-del-alprazolam**: escalate, 틀린 판정 테스트 ['n1', 'b1'], 정책 수정 X. 사유: 모델 분류를 사람이 확인해야 하는 변경 후보: 알프라졸람 반입 수량 상한 규정이 삭제돼 테이블에서 제외됐다.; 규칙 삭제는 사람이 확인한다
- **Yakgwa / syn-08-cond-add-ingredient**: escalate, 틀린 판정 테스트 ['n1', 'b1'], 정책 수정 X. 사유: 미해결 질문 1개
- **Yakgwa / syn-09-multi-zolpidem**: auto_update, 틀린 판정 테스트 ['b1', 'e1'], 정책 수정 X. 사유: 미해결 질문 1개
- **Pure LLM / real-01-x1-add-vyvanse-adderall**: escalate, 틀린 판정 테스트 ['n1', 'n2'], 정책 수정 X. 모델: The new document names brand medications (Vyvanse, Adderall) rather than ingredients, uses an unspecified relative date (
- **Pure LLM / real-02-a-stimulant-ban-to-permit**: auto_update, 틀린 판정 테스트 ['n1', 'n2'], 정책 수정 X. 모델: The new document removes the paragraph stating that stimulant raw materials cannot be imported/exported by carrying, so the prohibition rule for stimulant raw materials is no longer supported and must
- **Pure LLM / syn-02-attr-alprazolam-unit**: no_change, 틀린 판정 테스트 ['n1', 'e1'], 정책 수정 X. 모델: The document restates the same Alprazolam limit in a different unit: 0.1 g equals exactly 100 mg, which is a different numeric value than the existing 72 mg limit, so the policy must change. However,
- **Pure LLM / syn-08-cond-add-ingredient**: auto_update, 틀린 판정 테스트 없음, 정책 수정 X. 모델: The new document adds zopiclone alongside zolpidem with the same 300 mg per-ingredient limit, so a new quantity-limit rule for zopiclone is required. The zolpidem rule parameters are unchanged.
- **Pure LLM / syn-09-multi-zolpidem**: failed, 틀린 판정 테스트 ['b1', 'e1'], 정책 수정 X. 모델: LlmCutOff: nvidia/nemotron-3.5-super-vl-120b-a12b: 답이 max_tokens(8000)에서 잘렸다(추론이 길었음)
- **Rule-based / real-01-x1-add-vyvanse-adderall**: no_change, 틀린 판정 테스트 ['n1', 'n2'], 정책 수정 X.
- **Rule-based / real-02-a-stimulant-ban-to-permit**: no_change, 틀린 판정 테스트 ['n1', 'n2'], 정책 수정 X.
- **Rule-based / syn-03-attr-days-other**: no_change, 틀린 판정 테스트 ['b1', 'e1'], 정책 수정 X.
- **Rule-based / syn-05-attr-onexceed**: no_change, 틀린 판정 테스트 ['b1', 'e1'], 정책 수정 X.
- **Rule-based / syn-06-add-eszopiclone**: escalate, 틀린 판정 테스트 ['n1', 'b1', 'e1'], 정책 수정 X. 사유: 숫자 위치가 맞지 않음(0 vs 1)
- **Rule-based / syn-07-del-alprazolam**: escalate, 틀린 판정 테스트 ['n1', 'b1'], 정책 수정 X. 사유: 숫자 위치가 맞지 않음(1 vs 0)
- **Rule-based / syn-08-cond-add-ingredient**: no_change, 틀린 판정 테스트 ['n1', 'b1'], 정책 수정 X.
- **Rule-based / syn-09-multi-zolpidem**: auto_update, 틀린 판정 테스트 ['b1', 'e1'], 정책 수정 X.

## 5. 분석(에이전트 작성, 사람 검수 전)

- 이 표본(n=18, 시스템당 1회)에서는 Pure LLM이 정책 수정(55%)·E2E 판정(89%)·위험한 허용(2%) 모두 가장 좋았다. Yakgwa(E2E 76%)는 Rule-based(77%)와 비슷했고 Pure LLM에 못 미쳤다. Yakgwa 우위를 지지하는 결과가 아니다.
- Yakgwa는 자동 수정 정답 11건 중 3건만 수정했다(속성 변경 중 정확히 값만 바뀐 syn-01·02와 복합 syn-09(근거 초안 한 항목은 수정안에서 빠짐)). 13건을 사람 요청으로 돌렸고 정답이 보류가 아닌데 보류한 비율이 69%다. 가드가 보수적으로 막는 구조이며, 그 대가로 위험한 허용이 Static보다 낮고(7% vs 15%) 보류 재현율은 가장 높다(80%).
- Yakgwa가 막힌 원인(원시 결과 확인): (1) syn-04 "규정이 대상 성분 밖에도 적용되니 규정 전체를 바꿀지 확인"(codeine 규칙이 dihydrocodeine도 대상), (2) 신규 규칙·성분 추가(syn-06·08·09의 일부)는 "LLM 초안이라 성분명(INN)·판정 확인" 미해결 질문, (3) syn-03은 일수 한도 변경을 "로직 유형 코드 수정"으로 분류, (4) 삭제(syn-07)는 규칙 삭제를 항상 사람에게, (5) 실제 사례(real-01,02)는 모델 분류가 '규칙 변경 아님' 또는 '규칙 행으로 옮길 수 없음'으로 나옴, (6) 비규정(syn-10·11)도 "모델이 규칙 변경이 아니라면서 값을 적었다"로 보류.
- syn-05(초과 시 처분 승인->금지)는 Yakgwa·Rule-based가 변경을 놓쳐 '변경 없음'으로 끝냈다(자동 수정 못 하고 보류도 아님: 조용한 누락).
- Pure LLM 실패: syn-02(0.1 g=100 mg를 "다른 값"이라 해 놓고 수정 안 함), syn-09(추론이 길어 max_tokens 8000에서 잘림, 재시도도 잘림 -> failed), real-03(정답은 보류인데 자동 삭제 제안). 정책 수정이 틀려도 E2E가 맞는 경우가 있다(syn-08: 성분 추가를 새 규칙 파일로 낸 의미상 동치 수정이라 파일 단위 비교에서 X).
- Rule-based는 합성 숫자 문형에서만 맞고(syn-01·02·04) 단어 숫자("two months")·추가·삭제·처분 변경은 못 한다. 합성 문서가 숫자 문형이라 유리한 비교다.
- 회귀 오류율은 모든 시스템이 0%: 대조 규칙이 다른 파일이라 이번 수정이 건드리지 못했다. 회귀를 잡을 만큼 규칙이 겹치는 시나리오가 필요하다.
- 효율: Yakgwa 호출 2.2회·토큰 약 1.8만·144초/시나리오(일부 호출 지연으로 최대 15분), Pure LLM 1.1회·5천·36초. 비용은 가격 환경변수가 없어 N/A.
- 실행 이력: 최초 전체 실행 뒤 실제 사례 3건(real-02/04/05)의 기준 정책이 근거 출처 문제(스냅샷 없는 참조 출처는 근거가 될 수 없음)로 검증에 실패해 근거 출처를 승인 출처로 고치고 이 3건만 4시스템 재실행해 합쳤다. Rule-based는 정규식 결함(`%` 뒤 경계)을 고쳐 전 시나리오를 다시 돌렸다(LLM 없음).
