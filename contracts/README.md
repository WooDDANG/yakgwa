# 공유 계약 (`contracts/`)

2026-12-03

AI 유지보수 하네스와 FE·BE가 주고받는 데이터의 형식이다. [#14](https://github.com/WooDDANG/yakgwa/issues/14)의 1단계로, 테스트용 FE를 먼저 만들 수 있게 형식과 실제 실행 결과 예시를 둔다. 작업 API(작업 시작, 상태 조회)는 2단계에서 만든다.

## 파일

| 파일                            | 내용                                                                                                                       |
| :------------------------------ | :------------------------------------------------------------------------------------------------------------------------- |
| `patch-request.schema.json`     | 작업 시작 요청(`PatchRequest`). 입력은 시험 시나리오, 공식 출처 확인, 변경 점검 보고서, `RegulationDelta` 목록 중 하나다   |
| `regulation-delta.schema.json`  | 규정 변경 하나(`RegulationDelta`)와 판정 상태 코드(`DecisionStatus`)                                                       |
| `validation-result.schema.json` | 격리 검증 샌드박스에서 한 번 검증한 결과(`ValidationResult`)                                                               |
| `change-proposal.schema.json`   | 작업의 결과인 수정안(`ChangeProposal`)                                                                                     |
| `examples/requests/`            | 요청 예시 3개(시험 시나리오, 변경 목록, 공식 출처 확인). 작업 ID와 콜백 주소는 예시 값이다                                 |
| `examples/<시나리오>/`          | 시나리오마다 실제로 한 번 실행한 결과: `proposal.json`(수정안), `patch.diff`, `report.md`(변경 보고서), `logs/`(검증 로그) |

스키마는 JSON Schema 2020-12이고, 서로 `$id`(`urn:yakgwa:contract:…`)로 참조한다. 검증기에 네 스키마를 함께 등록해야 한다. 필드 이름은 snake_case다.

## 예시 결과

2026-12-03에 데모 판단 엔진(`ai/demo-target`)을 대상으로 시나리오마다 한 번씩 실행했다. 모델은 NVIDIA API의 Nemotron이다.

| 시나리오                  | 수정안 상태 | 처리 경로  | 볼 점                                                                             |
| :------------------------ | :---------- | :--------- | :-------------------------------------------------------------------------------- |
| S1 신규 의약품 추가       | `VALIDATED` | `DATA`     | 규칙 하나를 더했다. 대표 입력 1개의 판정이 엄격해진다. 독립 정답 2/2              |
| S2 기존 허용 기준 변경    | `VALIDATED` | `DATA`     | 기존 규칙을 시행 전날까지로 닫고 새 규칙(30일분 → 15일분)을 더했다. 독립 정답 4/4 |
| S3 새로운 판단 조건       | `VALIDATED` | `CODE`     | 모델이 새 조건의 처리기와 테스트를 썼다(파일 5개, 모델 요청 1회). 독립 정답 6/6   |
| S3b 입력이 모자란 새 조건 | `ESCALATED` | `ESCALATE` | 판단 입력(`PolicyInput`)에 체류 일수가 없어 모델이 보류했다(#9)                   |
| S4 정보 부족              | `ESCALATED` | `ESCALATE` | 대상 성분이 정해지지 않았다                                                       |
| S6 공식 자료 충돌         | `ESCALATED` | `ESCALATE` | 같은 대상에 서로 다른 변경이 두 개 있다                                           |
| S7 의미 없는 문서 변경    | `NO_CHANGE` | `NONE`     | 바꿀 것이 없다                                                                    |

## 화면에서 쓸 필드

- `status`: `VALIDATED`(검증 통과, 승인 대기), `NO_CHANGE`, `ESCALATED`(보류), `FAILED`(재시도 후에도 검증 실패). 하네스가 작업을 끝내지 못한 경우(`ERROR`)는 2단계의 작업 상태로 알린다.
- `routes`: 변경 ID마다 처리 경로와 이유. `risk`가 있으면 판정을 완화하는 변경이라 승인 전에 꼭 봐야 한다.
- `impact`: 대표 입력 14개의 변경 전후 판정(Shadow Impact Diff). `looser`가 `true`면 판정이 완화된 입력이다.
- `escalations`: 보류한 변경과 이유. `retryable`이 `true`면 다시 실행해 볼 수 있다(LLM 호출 실패 등).
- `ground_truth`: 독립 정답 평가(기대 판정이 있을 때). `under`가 1 이상이면 치명적 과소판정이라 승인할 수 없다.
- `attempts`: 정책 코드 수정 시도마다 모델의 결정, 정적 검사, 검증 요약과 다음 시도에 준 피드백.
- `validation_runs`: 검증 기록(종류, 시작·종료 시각, 통과 여부, 로그 파일과 해시). 로그 경로는 수정안 폴더 기준이다.
- `llm_usage`: 모델 요청 수, 토큰, 오늘 남은 요청 수.
- `base_commit`·`base_fingerprint`·`proposal_hash`: #8의 BE가 승인 시점에 기준과 수정안이 그대로인지 확인하는 값.
- 바뀐 파일의 diff와 변경 보고서는 `patch.diff`, `report.md`로 따로 받는다.

## 검사

`ai/`에서 다음을 실행하면 스키마 자체, 요청 예시, 결과 예시(해시와 로그 포함), 하네스가 만든 결과가 계약을 지키는지 확인한다.

```bash
uv run pytest tests/test_contracts.py
```

## 예시 다시 만들기

계약이나 하네스가 바뀌면 `ai/`에서 다음을 실행한다. 시나리오마다 새 응답 캐시로 실제 실행하므로 Docker와 LLM 키가 필요하고, S3와 S3b는 모델 요청을 한 번씩 쓴다. 결과가 시나리오의 기대와 다르면 종료 코드 1로 알린다.

```bash
uv run python -m patcher examples
```

`examples/`는 생성한 그대로 두어야 로그 해시가 맞으므로 Prettier 대상에서 뺐다.

## 아직 없는 것

- 작업 상태(`QUEUED` → `RUNNING` → `DONE` 또는 `ERROR`, 단계별 이벤트)와 작업 API: 2단계.
- `snapshots`: 공식 출처 확인 입력(3단계)에서 채운다. 지금 예시는 빈 배열이다.
- `base_commit`: 대상이 Git에 커밋된 그대로일 때만 채운다. 데모 판단 엔진은 아직 커밋되지 않아 `null`이고, 기준은 `base_fingerprint`다.
- `base_release`: BE가 기준 `PolicyRelease`를 알려 줄 때 채운다. 지금은 `null`이다.
