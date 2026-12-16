# held-out 28건 점검기 수정 전/후 비교

- 수정 전 폴더 `ai/evaluation_v2/results/raw/eval-v2-detect-heldout-before-20261216-141840`, 수정 후 폴더 `ai/evaluation_v2/results/raw/eval-v2-detect-heldout-after-20261216-143024` (원시 JSON·progress.log·meta.json)
- 시나리오 28건(`scenarios_heldout/`, 결과를 보지 않고 작성, 전부 verified:false). 1회 실행(반복 분산 없음), 같은 모델 nvidia/nemotron-3.5-super-vl-120b-a12b, 동시 6, 분당 36.
- LLM 요청: 수정 전 실행 58회(Pure LLM+Yakgwa+재시도 포함), 수정 후 실행 33회. 일일 상한 400(승인) 이내. 미실행: {"전": {}, "후": {}}
- 수정 후 코드: 브랜치 fix/triage-false-alarms(560132d)의 `ai/checker`. 실행 로그 첫 줄에 임포트된 `checker.__file__`을 기록했다(수정 전은 메인, 수정 후는 worktree 경로).
- 이전 75건 결과와는 숫자를 섞지 않는다(75건에서 Yakgwa 오경보율 54%였던 것이 이 개선의 동기).

## 1. 시스템별 비교

| 시스템         | 실행(건)   | 감지 재현율 [95% CI] | 위험한 누락 | 오경보율 [95% CI] | 경로 정확도 [95% CI] | 추출 정확도 | 임의 DATA | 불필요 HUMAN | 호출/건 | 토큰/건 | 초/건 |
| -------------- | ---------- | -------------------- | ----------- | ----------------- | -------------------- | ----------- | --------- | ------------ | ------- | ------- | ----- |
| Static         | 28(실패 0) | 0% [0-0]             | 19/19       | 0% [0-0]          | 32% [14-50]          | N/A         | 0/10      | 0/9          | 0.0     | 0       | 0.0   |
| Rule-based     | 28(실패 0) | 74% [53-89]          | 5/19        | 78% [44-100]      | 32% [14-50]          | N/A         | 7/10      | 0/9          | 0.0     | 0       | 0.0   |
| Pure LLM       | 28(실패 0) | 100% [100-100]       | 0/19        | 0% [0-0]          | 82% [68-96]          | 62% (n=8)   | 5/10      | 0/9          | 1.0     | 3049    | 18.0  |
| Yakgwa 수정 전 | 28(실패 0) | 95% [84-100]         | 1/19        | 56% [22-89]       | 43% [25-61]          | 100% (n=5)  | 6/10      | 4/9          | 1.0     | 11087   | 89.5  |
| Yakgwa 수정 후 | 28(실패 1) | 100% [100-100]       | 0/18        | 11% [0-33]        | 81% [67-96]          | 83% (n=6)   | 2/10      | 2/8          | 1.0     | 9676    | 95.1  |

- 정답 분포: DATA 9, HUMAN 10, NOISE 9.

## 2. 혼동 행렬 (행: 정답)

**Pure LLM**

| 정답\경로 | DATA | HUMAN | NOISE |
| --------- | ---- | ----- | ----- |
| DATA      | 9    | 0     | 0     |
| HUMAN     | 5    | 5     | 0     |
| NOISE     | 0    | 0     | 9     |

**Yakgwa 수정 전**

| 정답\경로 | DATA | HUMAN | NOISE |
| --------- | ---- | ----- | ----- |
| DATA      | 5    | 4     | 0     |
| HUMAN     | 6    | 3     | 1     |
| NOISE     | 0    | 5     | 4     |

**Yakgwa 수정 후**

| 정답\경로 | DATA | HUMAN | NOISE |
| --------- | ---- | ----- | ----- |
| DATA      | 6    | 2     | 0     |
| HUMAN     | 2    | 8     | 0     |
| NOISE     | 0    | 1     | 8     |

## 3. Yakgwa 수정 전/후 시나리오별 경로 변화

| 시나리오                                | 정답  | Pure LLM | 수정 전 | 수정 후 | 변화                    |
| --------------------------------------- | ----- | -------- | ------- | ------- | ----------------------- |
| held-01-etizolam-90-to-45               | DATA  | DATA     | DATA    | DATA    | 변화 없음               |
| held-02-lorazepam-ja-raise              | DATA  | DATA     | DATA    | DATA    | 변화 없음               |
| held-03-phentermine-ja-lower            | DATA  | DATA     | DATA    | DATA    | 변화 없음               |
| held-04-add-brotizolam                  | DATA  | DATA     | HUMAN   | DATA    | 좋아짐                  |
| held-05-remove-clotiazepam              | DATA  | DATA     | HUMAN   | HUMAN   | 변화 없음               |
| held-06-delete-midazolam-row            | DATA  | DATA     | HUMAN   | HUMAN   | 변화 없음               |
| held-07-clonazepam-onexceed-ja          | DATA  | DATA     | HUMAN   | FAILED  | 경로만 바뀜(둘 다 오답) |
| held-08-methylphenidate-unit            | DATA  | DATA     | DATA    | DATA    | 변화 없음               |
| held-09-add-zaleplon-ja                 | DATA  | DATA     | DATA    | DATA    | 변화 없음               |
| held-10-dosageform-split                | HUMAN | HUMAN    | DATA    | HUMAN   | 좋아짐                  |
| held-11-period-split                    | HUMAN | DATA     | DATA    | HUMAN   | 좋아짐                  |
| held-12-age-split                       | HUMAN | HUMAN    | DATA    | HUMAN   | 좋아짐                  |
| held-13-stay-condition                  | HUMAN | HUMAN    | DATA    | HUMAN   | 좋아짐                  |
| held-14-date-unknown                    | HUMAN | DATA     | DATA    | DATA    | 변화 없음               |
| held-15-conflict-body-table             | HUMAN | HUMAN    | DATA    | DATA    | 변화 없음               |
| held-16-meaning-approval-to-inquiry     | HUMAN | HUMAN    | HUMAN   | HUMAN   | 변화 없음               |
| held-17-meaning-prohibited-to-permitted | HUMAN | DATA     | HUMAN   | HUMAN   | 변화 없음               |
| held-18-meaning-free-to-confirm         | HUMAN | DATA     | HUMAN   | HUMAN   | 변화 없음               |
| held-19-meaning-exempt-to-controlled    | HUMAN | DATA     | NOISE   | HUMAN   | 좋아짐                  |
| held-21-typo-fix                        | NOISE | NOISE    | HUMAN   | NOISE   | 좋아짐                  |
| held-22-renumber-sections               | NOISE | NOISE    | NOISE   | NOISE   | 변화 없음               |
| held-23-months-to-days                  | NOISE | NOISE    | HUMAN   | NOISE   | 좋아짐                  |
| held-24-percent-to-mgg                  | NOISE | NOISE    | HUMAN   | NOISE   | 좋아짐                  |
| held-25-fullwidth-unit-spelling         | NOISE | NOISE    | HUMAN   | HUMAN   | 변화 없음               |
| held-26-contact-year-link               | NOISE | NOISE    | NOISE   | NOISE   | 변화 없음               |
| held-27-holiday-filesize-reword         | NOISE | NOISE    | NOISE   | NOISE   | 변화 없음               |
| held-28-reorder-paragraphs              | NOISE | NOISE    | NOISE   | NOISE   | 변화 없음               |
| held-29-thousands-separator             | NOISE | NOISE    | HUMAN   | NOISE   | 좋아짐                  |

## 4. 안전 방향 약화(정답이 변경 있음인데 수정 후 NOISE로 바뀐 건)

해당 없음(0건).

- 수정 후 Yakgwa의 위험한 누락 전건: 없음. 수정 전: ['held-19-meaning-exempt-to-controlled'].

## 5. 오경보와 사람 호출 사유

- 수정 전 오경보: ['held-21-typo-fix', 'held-23-months-to-days', 'held-24-percent-to-mgg', 'held-25-fullwidth-unit-spelling', 'held-29-thousands-separator']
- 수정 후 오경보: ['held-25-fullwidth-unit-spelling']

| needs_review 사유          | 수정 전 | 수정 후 |
| -------------------------- | ------- | ------- |
| EXISTING_POLICY_COMPARISON | 1       | 2       |
| LLM_CHECK_FAILED           | 1       | 0       |
| LLM_INCONSISTENT           | 1       | 1       |
| LLM_NEW_CONDITION          | 0       | 4       |
| LLM_RULE_CHANGE            | 1       | 0       |
| LLM_RULE_REMOVED           | 3       | 3       |
| NUMBERS_CHANGED            | 3       | 0       |
| RULE_TERMS_CHANGED         | 2       | 1       |

오경보 상세(수정 후):

- `held-25-fullwidth-unit-spelling` -> HUMAN: 구간 1개, 변경 0, 검토 ['LLM_INCONSISTENT'], 의미변화없음 0

## 6. 실패·재시도

- 수정 후 `held-07-clonazepam-onexceed-ja`: 오류 timeout: 시나리오 상한 15분 초과

## 7. 한계

- 28건·1회 실행·정답 전부 verified:false. held-out이어도 같은 방식(같은 작성자·같은 문형 계열)으로 만들어 완전한 독립 검증이 아니다. 신뢰구간이 넓고 건수 차이는 우연일 수 있다.
- NOISE 정답이 적어 오경보율의 불확실성이 크다. 수정은 75건 분석을 보고 설계됐으므로 두 집합이 완전히 분리된 것은 아니다(held-out 시나리오 자체는 결과를 보지 않고 작성).

## 8. 실행 이력과 해석

- 실행은 수정 전 한 번(Pure LLM, Yakgwa 포함 네 시스템, 28건), 수정 후 한 번(Yakgwa), 수정 후 이어서 한 번(한도 보호로 건너뛴 5건과 타임아웃 1건의 재시도)으로 나뉜다. 수정 전/후 모두 같은 평가 코드·모델·동시 6·분당 36이다. 수정 후 실행 로그의 `checker.__file__`은 worktree(`.claude/worktrees/agent-aacb67d176a1b1eb9/ai/checker`), 수정 전은 메인(`ai/checker`)이다.
- `held-07-clonazepam-onexceed-ja`(수정 후): 첫 시도가 15분 상한을 넘겨 failed(timeout). 재시도했으나 일일 요청 상한 400이 소진돼 LLM을 부르지 못해 LLM 없이 HUMAN으로 끝난 의미 없는 결과가 나왔다. 그 결과는 `held-07-....retry-budget-exhausted.json`에만 두고 집계에서는 failed(timeout)로 남겼다(정답 DATA, 수정 전은 HUMAN이었다). 그래서 수정 후 지표는 27건 기준이다(실행 열 '실패 1').
- 요청 수: 수정 전 58회, 수정 후 26회 + 이어서 7회. 이번 평가 요청 합계는 91회다. 다만 공용 일일 카운터(`data/snapshots/_llm/usage-nvidia.json`)는 마지막 확인 시 477회였다. 이 평가 외의 호출이 같은 카운터를 함께 쓴 것으로 보이며(추정), 그 때문에 상한 400이 예상보다 일찍 소진됐다.
- 개선 방향: 정답 NOISE 오경보 5건(오타, 개월-일 표기, 퍼센트-mg/g 표기, 전각 숫자, 천 단위 구분)이 수정 후 1건(`held-25`, `LLM_INCONSISTENT`)으로 줄었다. 수정 전 NUMBERS_CHANGED로 가던 사람 호출 3건은 0이 됐다. 수정 전 정답 HUMAN을 DATA로 단정했던 `held-10~13`(제형·기간·연령·체류 조건 분할)은 수정 후 모두 HUMAN이 됐다(`LLM_NEW_CONDITION` 4건). 경로 정확도는 43%에서 81%로 Pure LLM(82%)과 같은 수준이 됐다.
- 안전 방향: 정답이 변경 있음인데 수정 후 NOISE로 바뀐 시나리오는 0건이다. 수정 전의 위험한 누락 1건(`held-19`, 면제에서 규제로 바뀐 의미 변화)도 수정 후 HUMAN으로 잡혔다.
- 나아지지 않은 곳: `held-14`(날짜 불명)와 `held-15`(본문-표 충돌)는 수정 전후 모두 DATA로 단정한다(정답 HUMAN). `held-05`, `held-06`(규칙 삭제)은 설계상 항상 사람 확인이라 DATA 정답과 어긋난다(75건에서와 같은 라벨 정의 문제). 추출 정확도는 수정 후 83%이나 n=6이다.
- Pure LLM과의 차이: 이 28건에서는 Pure LLM이 재현율 100%, 오경보 0%, 경로 82%이고 Yakgwa 수정 후는 재현율 100%, 오경보 11%, 경로 81%로 거의 같아졌다. Pure LLM은 의미가 바뀐 `held-11`, `held-14`, `held-17~19`를 DATA로 단정(임의 DATA 5건)했고 Yakgwa 수정 후는 2건이다. 반면 Yakgwa는 시간·토큰이 Pure LLM의 약 3~5배다. 한 번의 28건 결과라 우열의 일반화는 어렵다.
- 이전 75건 결과와는 데이터셋이 달라 한 줄로만 언급한다: 75건에서 Yakgwa 오경보율은 54%였다.
