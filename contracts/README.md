# 공유 계약 (`contracts/`)

2026-12-04

AI 유지보수 하네스와 FE·BE가 주고받는 데이터의 형식이다. 용어는 저장소 루트 `GLOSSARY.md`의 "유지보수 실행과 수정안", "검증과 판정 비교"를 따르고, 명세는 [#26](https://github.com/WooDDANG/yakgwa/issues/26)이다. 1단계로 형식과 실제 실행 결과 예시를 두었고, 2단계로 유지보수 실행 API를 열었다. 테스트용 FE와 BE는 예시로 화면과 저장 모델을 먼저 만들고, 실행 API로 AI를 직접 실행할 수 있다.

## 파일

| 파일                            | 내용                                                                                                                                                                                                                                                                                                                                                                                                                    |
| :------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `patch-request.schema.json`     | 유지보수 실행 시작 요청(`PatchRequest`). 입력은 시험 시나리오, 공식 출처 점검, 점검 결과, `RegulationDelta` 목록, Delta v2 목록 중 하나다. 요청 종류(`purpose`: 운영·시연)와 대상(`target`: 실제 BE·데모), 기준 커밋(`base_commit`)을 함께 받는다(#290). 실제 BE 대상은 `options.research: true`로 연구 에이전트를, `options.assessment_impact: true`로 수정안의 대표 입력 판정 비교를 켤 수 있다(기본 끄기, #294·#323) |
| `check-result.schema.json`      | 점검 결과(`CheckResult`). 변경 점검기(`ai/checker`)의 출력이자 유지보수 실행의 입력으로, 하네스가 읽는 항목(`changes`, `needs_review`, `llm_dismissed`, `source_alerts`)의 모양을 정한다                                                                                                                                                                                                                                |
| `maintenance-run.schema.json`   | 유지보수 실행 상태(`MaintenanceRun`): 실행 상태, 현재 단계, 단계별 이벤트, 실행 결과, 승인 가능, 실행 오류                                                                                                                                                                                                                                                                                                              |
| `regulation-delta.schema.json`  | 규정 변경 하나(`RegulationDelta`)와 판정 상태 코드(`DecisionStatus`)                                                                                                                                                                                                                                                                                                                                                    |
| `validation-result.schema.json` | 격리 검증 샌드박스에서 한 번 검증한 결과(`ValidationResult`). 실제 저장소 검증(`RepoRunner`)은 정책 적재 검증 결과(`policy_load`)를 더한다                                                                                                                                                                                                                                                                              |
| `change-proposal.schema.json`   | 유지보수 실행의 수정안(`ChangeProposal`). 실행 결과가 검증 통과나 검증 실패일 때만 있다                                                                                                                                                                                                                                                                                                                                 |
| `examples/requests/`            | 요청 예시 3개(시험 시나리오, 변경 목록, 공식 출처 점검). 실행 ID는 예시 값이다. 점검 결과 입력은 공식 출처를 하나 이상 확인한 것이어야 하고, 변경 ID는 겹치면 안 된다                                                                                                                                                                                                                                                   |
| `examples/<시나리오>/`          | 시나리오마다 실제로 한 번 실행한 결과: `run.json`(유지보수 실행 상태와 단계 이벤트), `report.md`(변경 보고서), `logs/`(검증 시도의 로그). 수정안이 있는 실행 결과(S1, S2, S3)에만 `proposal.json`(수정안)과 `patch.diff`가 있다                                                                                                                                                                                         |

스키마는 JSON Schema 2020-12이고, 서로 `$id`(`urn:yakgwa:contract:…`)로 참조하므로 검증기에 여섯 스키마를 함께 등록해야 한다. 위 유지보수 계약의 필드 이름은 snake_case다.

## 계약 원본 규칙 (#271)

[#271의 남은 결정 정리](https://github.com/WooDDANG/yakgwa/issues/271)(2026-12-07)에 따라 앞으로 이 폴더의 계약은 두 갈래로 관리한다.

| 갈래                                         | 원본                  | 표기       | 규칙                                                                                                                                                                                                                                                                                                                 |
| :------------------------------------------- | :-------------------- | :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 판정·규정 계약 (판정 요청·결과, Delta v2 등) | BE Zod                | camelCase  | JSON Schema와 FE 타입을 BE Zod에서 생성한다. 생성물은 직접 고치지 않고, CI가 다시 생성한 결과와 diff가 없는지 검사한다([#277](https://github.com/WooDDANG/yakgwa/issues/277)). FE와 AI는 생성물을 쓴다([#278](https://github.com/WooDDANG/yakgwa/issues/278), [#279](https://github.com/WooDDANG/yakgwa/issues/279)) |
| 기존 유지보수 계약 (위 표의 여섯 스키마)     | 이 폴더의 JSON Schema | snake_case | 소비자(AI 하네스, 테스트용 FE·BE)가 새 계약으로 옮겨갈 때까지 지금처럼 손으로 관리한다. 옮겨가기 전에는 지우거나 이름을 바꾸지 않는다. `RegulationDelta`는 Delta v2(`regulation/delta.schema.json`, [#287](https://github.com/WooDDANG/yakgwa/issues/287))로 옮겨가며, 하네스가 Delta v2를 쓰기 전까지 그대로 둔다   |

- 계약을 바꾸는 PR은 저장소 소유자가 승인한다.
- 판정·규정 계약의 생성 명령과 생성물 위치는 [#277](https://github.com/WooDDANG/yakgwa/issues/277)에서 정하고 이 문서에 적는다.
- 설계 배경과 원안(JSON Schema를 원본으로 두는 안)은 [글로벌 규제 설계서](../docs/architecture/global-regulatory-architecture.md) §4.3에 있다.

## 유지보수 실행 API (2단계)

`ai/`에서 `uv run python -m patcher serve`로 띄운다. 기본 주소는 `http://127.0.0.1:8000`(`AI_PORT`)으로 BE의 `AI_SERVICE_URL` 기본값과 같고, 내부망 전용이다. 요청과 결과의 형식은 이 폴더의 스키마가 정한다. FastAPI가 기본으로 여는 문서 경로(`/docs`, `/redoc`, `/openapi.json`)는 토큰 검사를 받지 않아 껐다.

| 요청                          | 응답                                                                                                                                                                           |
| :---------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                 | `{"status": "ok"}`. BE의 하네스 연결 점검(#18)이 부른다. 토큰이 맞아야 `200`이다                                                                                               |
| `GET /scenarios`              | 시험 시나리오 목록(ID, 제목, 기대 처리 경로, 독립 정답이 있는지)                                                                                                               |
| `POST /runs`                  | 본문은 `PatchRequest`. 검사한 뒤 곧바로 `202`와 `MaintenanceRun`을 돌려주고 실행은 따로 한다                                                                                   |
| `GET /runs/{run_id}`          | `MaintenanceRun`. 끝날 때까지 2~3초마다 조회하면 된다                                                                                                                          |
| `GET /runs/{run_id}/proposal` | `ChangeProposal`. 실행 결과가 검증 통과나 검증 실패일 때만 있다. 실행이 아직 끝나지 않았으면 `409`, 실행 오류이거나 수정안이 없는 실행 결과(변경 없음, 사람 확인 필요)면 `404` |
| `GET /runs/{run_id}/diff`     | `patch.diff`(텍스트). 응답 코드는 `/proposal`과 같다                                                                                                                           |
| `GET /runs/{run_id}/report`   | 변경 보고서(Markdown). 끝난 실행(`DONE`)마다 있다. 아직 끝나지 않았으면 `409`, 실행 오류면 `404`                                                                               |

- **내부 토큰:** BE의 내부 HTTP 계약을 따른다. 모든 요청(`/health` 포함)은 `x-internal-token` 헤더에 BE와 같은 내부 토큰(`AI_INTERNAL_TOKEN`)을 담는다. 하네스는 환경 변수나 저장소 루트 `.env`에서 읽고, 없거나 다르면 `401`로 답한다. `.env.example`의 예시 값 그대로면 하네스를 띄우지 않는다. 토큰 검사는 앱의 모든 라우트에 걸린다. 테스트용 FE도 같은 값을 쓴다.
- **한 번에 한 실행:** 유지보수 실행이 진행 중일 때 시작을 요청하면 `409`와 `running_run_id`를 돌려준다. 같은 실행 ID를 다시 쓰면 `409`다.
- **종료와 재시작:** 하네스가 끝날 때 진행 중인 실행은 실행 프로세스와 검증 컨테이너를 멈추고 `ERROR`로 닫는다. 다시 시작하면 끝나지 않은 채 남은 실행의 프로세스와 컨테이너를 찾아 멈춘 뒤 `ERROR`로 닫는다. 남은 것이 없음을 확인하지 못하면(`ps`나 `docker`에 묻지 못함) 확인될 때까지 새 실행 요청에 `409`로 답하고, `running_run_id`는 그 이전 실행이다.
- **운영·시연 요청과 대상(#290):** `purpose`가 `operation`이면 운영 요청, 없거나 `demo`면 시연 요청이다. `target`이 `backend`면 실제 BE 대상(저장소의 정책 원본과 BE, `ai/patcher/backend.py`), `demo`면 데모 판단 엔진(`ai/demo-target`)이다. 대상이 없으면 `official_sources`·`check_result`·`deltas_v2`는 실제 BE, `scenario`·`deltas`는 데모 대상이다. 운영 요청이 데모 대상이나 시험 시나리오를 가리키면 `422`다. `scenario`·`deltas`는 데모 대상에서만, `official_sources`·`deltas_v2`는 실제 BE 대상에서만 실행하고, `base_commit`은 실제 BE 대상에만 쓴다(없으면 하네스 저장소의 HEAD). 승인 가능은 실제 BE 대상 운영 요청의 검증 통과 수정안뿐이다.
- **입력 검사:** 계약에 맞지 않거나 없는 시나리오를 요청하면 `422`와 `errors` 목록을 돌려준다. 오류마다 필드 경로가 붙는다(예: `input/check_result/changes/0: 'rule' is a required property`). 점검 결과 입력은 `check-result.schema.json`으로 항목의 모양까지 검사한다. 공식 출처 점검 입력의 `source_ids`는 점검기 공식 출처 목록(`ai/checker/sources.toml`)의 ID여야 하고, 모르는 ID는 `422`다(없으면 전부). 요청마다 콜백 주소를 받지 않는다(3단계에서 AI가 `BE_INTERNAL_URL`로 보낸다). 없는 실행은 `404`다.
- **제한 시간:** 실행마다 15분이다(`AI_RUN_TIMEOUT`, 초). 넘기면 실행 프로세스와 그 실행의 검증 컨테이너를 멈추고 `ERROR`로 끝낸다. 마감 시각(`run.json`의 `deadline_at`)을 넘겨 끝난 실행도 결과를 버리고 `ERROR`로 적는다(감시 주기 사이에 끝났더라도).
- **공식 출처 점검 입력(#291):** 한 실행이 공식 출처 수집 → 원문 스냅샷 → 규칙 대조·LLM 분류로 점검 결과를 만든 뒤, 점검 결과 입력과 같은 실제 BE 대상 경로(Delta v2 → 적용·검증 → 수정안·변경 보고서)로 이어진다. 규칙 대조는 기준 커밋의 정책 원본 사본으로 한다. 출처마다 점검 결과와 재시도, 일부 출처 수집 실패는 `CHECKING_SOURCES` 단계 이벤트로 남는다. 수집하지 못한 출처는 `delta_results`에 사람 확인 필요 항목(`check_result/source_alerts/<n>`)이 되고, 요청한 출처를 하나도 수집하지 못하면 실행 오류(`ERROR`)다. 실행 API가 실행을 멈추면 그때 단계로 중단 이벤트를 남긴다. 만든 점검 결과는 결과 폴더의 `logs/check-result.json`, 비교한 원문 스냅샷은 수정안의 `snapshots`와 변경 보고서의 "공식 출처 점검"에 남는다.
- **공식 출처 점검 입력(#291):** 한 실행이 공식 출처 수집 → 원문 스냅샷 → 규칙 대조·LLM 분류로 점검 결과를 만든 뒤, 점검 결과 입력과 같은 실제 BE 대상 경로(Delta v2 → 적용·검증 → 수정안·변경 보고서)로 이어진다. 규칙 대조는 기준 커밋의 정책 원본 사본으로 한다. 출처마다 점검 결과와 재시도, 일부 출처 수집 실패는 `CHECKING_SOURCES` 단계 이벤트로 남는다. 수집하지 못한 출처는 `delta_results`에 사람 확인 필요 항목(`check_result/source_alerts/<n>`)이 되고, 요청한 출처를 하나도 수집하지 못하면 실행 오류(`ERROR`)다. 실행 API가 실행을 멈추면 그때 단계로 중단 이벤트를 남긴다. 만든 점검 결과는 결과 폴더의 `logs/check-result.json`, 비교한 원문 스냅샷은 수정안의 `snapshots`와 변경 보고서의 "공식 출처 점검"에 남는다.
- **CORS:** 브라우저의 테스트용 FE는 개발 환경에서만 `AI_CORS_ORIGINS`(쉼표로 구분한 주소)에 적은 곳에서 부를 수 있다.

```bash
curl -s -X POST http://127.0.0.1:8000/runs \
  -H "x-internal-token: $AI_INTERNAL_TOKEN" -H "Content-Type: application/json" \
  -d '{"input": {"kind": "scenario", "scenario_id": "S1"}}'
```

## 예시 결과

2026-12-04에 데모 판단 엔진(`ai/demo-target`)을 대상으로 시나리오마다 한 번씩 실행했다. 모델은 NVIDIA API의 Nemotron이고, 모델 요청은 S3과 S3b에서 한 번씩 썼다. 수정안은 검증 통과한 S1, S2, S3에만 있고, 나머지는 변경 보고서만 있다. 변경 보고서의 제목과 마지막 줄은 같은 실행 결과로 다시 렌더링했다(모델 요청 없음).

| 시나리오                  | 실행 결과   | 승인 가능    | 처리 경로  | 볼 점                                                                                                                                                                                                                                  |
| :------------------------ | :---------- | :----------- | :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1 신규 의약품 추가       | `VALIDATED` | 아니오(가상) | `DATA`     | 규칙 하나를 더했다. 대표 입력 1개의 판정이 엄격해진다. 독립 정답 2/2. 만든 규칙으로 된 시험 시나리오라 승인할 수 없다                                                                                                                  |
| S2 기존 허용 기준 변경    | `VALIDATED` | 아니오(가상) | `DATA`     | 기존 규칙을 시행 전날까지로 닫고 새 규칙(30일분 → 15일분)을 더했다. 독립 정답 4/4                                                                                                                                                      |
| S3 새로운 판단 조건       | `VALIDATED` | 예           | `CODE`     | 모델이 새 조건의 처리기와 테스트를 썼다(파일 5개, 모델 요청 1회). 독립 정답 6/6                                                                                                                                                        |
| S3b 입력이 모자란 새 조건 | `ESCALATED` | 아니오       | `ESCALATE` | 판단 입력(`PolicyInput`)에 체류 일수가 없어 모델이 사람 확인 필요로 넘겼다(#9). 2026-12-03에는 세 번 연속 `supplyDays`(며칠분)로 대신 계산해 처리기를 만들었다. 그런 수정안은 S3b의 독립 정답(졸피뎀은 `UNKNOWN`)에서 검증 실패가 된다 |
| S4 정보 부족              | `ESCALATED` | 아니오       | `ESCALATE` | 대상 성분이 정해지지 않았다                                                                                                                                                                                                            |
| S6 공식 자료 충돌         | `ESCALATED` | 아니오       | `ESCALATE` | 같은 대상에 서로 다른 변경이 두 개 있다                                                                                                                                                                                                |
| S7 의미 없는 문서 변경    | `NO_CHANGE` | 아니오       | `NONE`     | 바꿀 것이 없다                                                                                                                                                                                                                         |

## 화면에서 쓸 필드

유지보수 실행 상태(`MaintenanceRun`):

- `status`(실행 상태): `QUEUED` → `RUNNING` → `DONE` 또는 `ERROR`. `ERROR`는 실행 오류(샌드박스 없음, 수정 전 엔진의 기준 검증 실패, 제한 시간 초과, 예기치 않은 오류)이고 `error`에 까닭이 있다. 실행 오류는 실행 결과가 아니다.
- `stage`와 `events`: 진행 중인 단계와 단계마다의 한국어 메시지. 단계는 `CHECKING_SOURCES`(공식 출처 수집·점검, 공식 출처 점검 입력만), `ROUTING`(처리 경로), `RESEARCHING`(연구 에이전트의 근거 찾기, 요청의 `options.research`를 켠 실제 BE 대상 실행만), `BASELINE`(기준 검증), `DATA_PATCH`, `CODE_PATCH`(시도 n/최대), `VALIDATING`(전체 검증), `EVALUATING`(독립 정답 평가) 순이다.
- `result`: `DONE`인 실행의 실행 결과. `VALIDATED`(검증 통과)·`FAILED`(검증 실패)면 수정안이 있고(수정안의 `status`와 같다), `NO_CHANGE`(변경 없음)·`ESCALATED`(사람 확인 필요)면 변경 보고서만 있다.
- `approvable`: `DONE`인 실행의 수정안을 승인할 수 있는가. 수정안이 없는 실행 결과는 `false`다. 승인 버튼은 이 값으로만 연다.
- `input_kind`: `scenario`면 시험 시나리오로 시작한 실행이다.
- `purpose`·`target`: 요청 종류(운영·시연)와 대상(실제 BE·데모). 요청에 없었으면 정한 기본값이다.
- `base_commit`·`base_fingerprint`: 끝난 실행의 기준 커밋과 대상 지문(실행 기록). 수정안이 없는 실행 결과에도 있다.
- `delta_results`: 실제 BE 대상 실행의 항목마다 처리 결과(`VALIDATED`·`FAILED`·`ESCALATED`·`NO_CHANGE`), 경로(`CODE`는 늘 사람 확인 필요), 까닭, Delta v2 항목의 시행일과 그 근거(`effective_date`: `date`·`status`·`reason`, #325). 수정안이 없는 실행에서도 화면이 사람 확인 필요의 까닭을 보여 줄 수 있다. 항목별 diff와 검증 결과는 수정안의 `delta_results`에 있다.

수정안(`ChangeProposal`):

- `status`(실행 결과): `VALIDATED`(검증 통과: 검증과, 있으면 독립 정답 평가까지 통과) 또는 `FAILED`(검증 실패: 전체 검증이나 독립 정답 평가 실패, 정책 코드 수정 시도 소진). 변경 없음과 사람 확인 필요로 끝난 실행에는 수정안이 없으니 이유는 변경 보고서(`/report`)에서 본다.
- `approvable`: 승인할 수 있는가. `status`가 `VALIDATED`이고, 만든 규칙(가상)으로 된 시험 시나리오가 아니고, 실제 BE 대상의 운영 요청일 때만 `true`다(#290부터 데모 대상과 시연 요청은 `false`). 그 까닭은 `notes`에 있다.
- `target_kind`·`purpose`·`regulation_deltas`·`delta_results`·`deleted_files`: 실제 BE 대상 실행에서 대상, 요청 종류, 적용하려 한 Delta v2, 항목별 처리 결과(diff·검증 결과·시행일과 근거 포함), 지우는 파일. 실제 BE 대상 수정안의 `files`와 `patch.diff`는 검증 통과 항목만 합친 것이고, `target`은 저장소 루트(`.`)다.
- `routes`: 변경 ID마다 처리 경로와 이유. `risk`가 있으면 판정을 완화하는 변경(옛 값·새 값으로 계산)이거나 완화 여부를 판단할 수 없는 변경이라 승인 전에 꼭 봐야 한다.
- `impact`: 대표 입력 14개와, 기준값을 바꾸는 변경이면 옛 값·새 값과 그 사이 값의 경계 사례(`probe-…`)의 변경 전후 판정(판정 변화). `looser`가 `true`면 판정이 완화된 입력이다.
- `escalations`: 일부 변경만 사람 확인 필요로 넘겼을 때 그 변경과 이유. `retryable`이 `true`면 다시 실행해 볼 수 있다(LLM 호출 실패 등). 공식 출처를 받지 못한 경보는 `SOURCE_ERROR` 변경으로 넘긴다. 넘긴 변경만 있는 실행은 변경 보고서의 "사람이 볼 것"에 같은 내용을 적는다.
- `ground_truth`: 독립 정답 평가(기대 판정이 있을 때). 하나라도 틀리면 `status`는 `FAILED`이고, `under`가 1 이상이면 과소판정이 있다.
- `attempts`: 정책 코드 수정 시도마다 모델의 결정, 정적 검사, 검증 요약과 다음 시도에 준 피드백.
- `validation_attempts`(검증 시도): 종류는 `BASELINE`(기준 검증), `CODE_PATCH`(정책 코드 수정 시도, 변경 ID와 시도 번호), `SANDBOX`(수정안 전체 검증), `GROUND_TRUTH`(독립 정답 평가: 시험 파일 없이 읽기 전용으로 따로 실행)다. 시작·종료 시각, 통과 여부, 로그 파일과 해시가 있고 로그 경로는 결과 파일 폴더 기준이다. ERD의 `ValidationAttempt`에 그대로 저장할 수 있다.
- `llm_usage`: 모델 요청 수, 토큰, 오늘 남은 요청 수.
- `base_commit`·`base_fingerprint`·`proposal_hash`: #8의 BE가 승인 시점에 기준과 수정안이 그대로인지 확인하는 값.

## 검사

`ai/`에서 다음을 실행하면 스키마 자체, 요청과 결과 예시(해시와 로그 포함), 판정 계약의 공통 fixture, 하네스와 실행 API가 만든 결과가 계약을 지키는지 확인한다. 변경 점검기의 실제 출력이 점검 결과 계약을 지키는지는 점검기 시험(`tests/test_triage.py`, `tests/test_table_pipeline.py`, `tests/test_check_source.py`)이 확인한다.

```bash
uv run pytest tests/test_contracts.py tests/test_api.py
```

## 예시 다시 만들기

계약이나 하네스가 바뀌면 `ai/`에서 다음을 실행한다. 시나리오마다 새 응답 캐시로 실제 실행하므로 Docker와 LLM 키가 필요하고, S3와 S3b는 모델 요청을 한 번씩 쓴다. 결과가 시나리오의 기대와 다르거나 실행 오류가 나면 종료 코드 1로 알린다.

```bash
uv run python -m patcher examples
```

`examples/`는 생성한 그대로 두어야 로그 해시가 맞으므로 Prettier 대상에서 뺐다. 예시는 #290 이전에 만든 것이라 S3의 `approvable`이 `true`다. 지금은 데모 대상의 수정안이라 `false`가 된다.

## 판정 계약 (`assessment/`, #277)

판정 요청·결과와 추가 질문·답의 계약이다. 원본은 BE Zod(`be/src/dto/assessment.dto.ts`)이고, 이 폴더의 JSON Schema는 생성물이다([ADR-0009](../docs/adr/0009-be-zod-contract-source.md)). 필드 이름은 camelCase다.

| 파일                                  | `$id`                                     | Zod 원본            |
| :------------------------------------ | :---------------------------------------- | :------------------ |
| `assessment/request.schema.json`      | `urn:yakgwa:contract:assessment:request`  | `assessmentRequest` |
| `assessment/result.schema.json`       | `urn:yakgwa:contract:assessment:result`   | `assessmentResult`  |
| `assessment/question.schema.json`     | `urn:yakgwa:contract:assessment:question` | `followUpQuestion`  |
| `assessment/answer.schema.json`       | `urn:yakgwa:contract:assessment:answer`   | `followUpAnswer`    |
| `assessment/fixtures/<계약>/valid/`   | 계약을 지키는 공통 fixture                |                     |
| `assessment/fixtures/<계약>/invalid/` | 계약을 어기는 공통 fixture                |                     |

- **생성:** 저장소 루트에서 `pnpm run contracts:generate`. BE Zod에서 JSON Schema를 만든 뒤, 그 JSON Schema에서 FE 타입 `fe/src/contracts/assessment.generated.ts`(`json-schema-to-typescript`, #278)를 만든다. 생성물은 직접 고치지 않는다(JSON Schema는 `$comment`, FE 타입은 파일 머리 주석으로 표시). Zod 정의를 고친 뒤 다시 생성해 함께 커밋한다.
- **검사:** `pnpm run contracts:check`가 Zod 정의에서 다시 만든 JSON Schema와, 그 JSON Schema에서 다시 만든 FE 타입을 커밋한 파일과 비교한다. Backend CI(JSON Schema), Frontend CI(FE 타입)와 `pnpm run check:push`(둘 다)가 이 검사를 하므로, 생성물을 갱신하지 않으면 실패한다.
- **FE 타입:** FE는 `fe/src/features/assessment/types.ts`에서 생성된 타입을 다시 내보내고, 판정 상태 코드·근거 등은 생성된 타입에서 뽑은 별칭만 둔다. 계약 필드가 바뀌면 FE 타입 검사(`pnpm --dir fe run typecheck`)가 쓰는 곳에서 실패한다. 조회 기록 API(조회 기록 ID 등)는 아직 생성 계약이 아니라 FE가 판정 결과 계약에 더해 정한다(`AssessmentResponse`).
- **참조:** 판정 요청은 답 계약을, 판정 결과는 추가 질문 계약을 `$id`로 참조한다. 검증기에 네 스키마를 함께 등록하고, 외부 네트워크로 `$ref`를 풀지 않는다. AI의 검증기(`ai/patcher/contracts.py`)는 이 폴더 아래의 `*.schema.json`을 하위 폴더까지 모두 `$id`로 등록하며(`contract_validator("assessment:request")` 등), 같은 스키마 안이나 등록한 `$id`가 아닌 `$ref`가 있으면 읽을 때 실패한다.
- **다른 필드:** 판정 요청과 답은 정의하지 않은 필드를 막는다. 판정 결과와 추가 질문은 다른 필드를 허용하므로(Zod가 버리고 통과시킨다), 조회 기록 ID 등이 더해진 `POST /api/assessments` 응답도 판정 결과 계약으로 검증할 수 있다.
- **fixture:** BE 시험(`be/tests/contracts.test.ts`)이 fixture마다 Zod와 생성한 JSON Schema(Ajv 2020)의 결과가 기대와 같은지 확인한다. FE 시험(`fe/src/contracts/assessment.fixtures.test.tsx`)은 판정 결과 valid fixture를 생성된 타입으로 받아 결과 화면에 보여 주고, 추가 질문에 답한 값이 답 valid fixture와 같은 모양인지 확인한다. AI 시험(`ai/tests/test_contracts.py`)도 같은 fixture를 생성한 JSON Schema로 검증해 같은 유효·무효 결과를 확인한다(#279). JSON Schema로 표현하지 못하는 Zod 검사(`unit`의 앞뒤 공백 제거 뒤 길이)는 생성물에 없으므로, 그런 사례는 fixture에 두지 않는다.
- **추가 질문(#280):** 질문은 Input Registry 필드에서 만들고 `questionId`(`<fieldId>:<medicationId>`), `fieldId`, `kind`(`quantity`·`boolean`·`enum`·`date`), `constraints`(quantity면 `unit`, `exclusiveMinimum`, enum이면 `values`)를 담는다. quantity 질문은 예전 클라이언트 호환을 위해 `unit`도 함께 주지만, FE는 `kind`와 `constraints`만 읽는다(ADR-0008, #281). 여행 전체 질문(#282)은 `medicationId`가 `null`이고 `questionId`가 `<fieldId>`다(fixture `question/valid/trip-date.json`). FE는 계약에 없는 `kind`를 확인 필요로 보여 주고 답을 보내지 않는다.
- **판정 세션(#283):** 판정 요청은 선택 필드 `sessionId`(UUID)로 앞선 판정 응답의 판정 세션을 이어 간다(fixture `request/valid/session-answers.json`). 세션을 이어 가면 그 세션이 발급한 추가 질문의 답만 쓰고, 정책 버전이 바뀌었거나 세션이 만료되면 `409`다([ADR-0010](../docs/adr/0010-judgement-session-pins-policy-version.md)). 판정 결과 계약의 `sessionId`는 선택 필드이며 판정 응답(`POST /api/assessments`)에만 있고 조회 기록 스냅샷에는 없다(fixture `result/valid/assessment-response.json`).
- **답 값(#282):** `value`는 질문의 kind에 따라 quantity면 `{ amount, unit? }`, boolean이면 `true`·`false`, enum이면 `constraints.values` 중 하나, date면 `YYYY-MM-DD` 문자열이다(fixture `answer/valid/boolean-false.json`, `enum.json`, `trip-date.json`). JSON Schema는 이 세 모양만 정하고, kind·제약(enum 값 목록, quantity 하한, 날짜 형식)에 맞는지는 BE가 판정 요청을 받을 때 Input Registry로 검사해 맞지 않으면 `400`이다. 그래서 "quantity 질문에 `true`"처럼 레지스트리를 알아야 하는 사례는 공통 fixture에 두지 않고 BE 시험(`be/tests/follow-up-questions.test.ts`, `be/tests/input-registry.test.ts`)에서 확인한다. fixture의 `example.*` 필드는 계약을 보이기 위한 예시이고 정책 기준이 아니다.
- **답(#280):** 예전 조회 기록을 재조회할 수 있도록 예전 질문 ID(`TRAVELER_DAILY_DOSE:<medicationId>`)의 답도 받는다(fixture `answer/valid/legacy-question-id.json`). quantity 답은 `value.unit`을 줄 수 있고, 질문의 `constraints.unit`과 다르면 그 기준만 판단 보류가 된다. 예전 질문 종류(`kind: TRAVELER_DAILY_DOSE`)는 지금의 추가 질문 계약에 맞지 않지만, 조회 기록 상세(`GET /api/assessments/history/{historyId}`)는 저장된 예전 질문을 그대로 돌려준다.

## 규정 변경 계약 (`regulation/`, #287)

Canonical Regulation Delta v2다. 유지보수 실행이 정책 원본의 규정 파일 하나(`data/policies/regulations/<나라 코드>/<규정 ID>.json`)나 성분군 파일 하나(`data/policies/ingredient-groups/<성분군 ID>.json`, #326)를 어떻게 바꾸자고 하는지 나타낸다. 원본은 BE Zod(`be/src/dto/regulation-delta.dto.ts`)이고 후보·이전 규정과 성분군은 정책 원본 적재기의 스키마(`regulationFile`·`ingredientGroupFile`)를 그대로 쓴다. 필드 이름은 camelCase다. 설계 배경은 [설계서](../docs/architecture/global-regulatory-architecture.md) §8.4에 있다.

| 파일                                 | `$id`                                  | Zod 원본          |
| :----------------------------------- | :------------------------------------- | :---------------- |
| `regulation/delta.schema.json`       | `urn:yakgwa:contract:regulation:delta` | `regulationDelta` |
| `regulation/fixtures/delta/valid/`   | 계약을 지키는 공통 fixture(가상 변경)  |                   |
| `regulation/fixtures/delta/invalid/` | 계약을 어기는 공통 fixture             |                   |

- **대상 종류(`targetKind`, #326):** `REGULATION`(적지 않으면 이것)은 규정 파일을 바꾸고 `targetRuleId`·`beforeRuleRef`를 쓴다. `INGREDIENT_GROUP`은 성분군 파일을 바꾸고 `targetGroupId`·`beforeGroupRef`(`data/policies/ingredient-groups/<targetGroupId>.json`)를 쓴다. 두 종류의 필드는 섞을 수 없다. 성분군의 구성원이 바뀌면 그 성분군을 쓰는 모든 규정이 적재 때 새 버전이 된다. 더하기만 한 변경이라 `contractVersion`은 `2.0.0`이고 예전 delta도 계약을 지킨다(fixture `delta/valid/group-*.json`).
- **op별 모양:** `ADD`는 `beforeRuleRef`가 `null`이고 `proposedChanges`가 문서 전체(`path: ""`)를 완전한 후보 규정(`after`)으로 만드는 변경 하나다. `REMOVE`는 이전 규정 참조(`beforeRuleRef`), 이전 규정 전체(`before`), 폐지·대체 근거(`removal.basis`가 `REPEALED`, 또는 `REPLACED`와 대체 규정 `replacedBy`)가 있어야 한다. 원문에서 글이나 행이 사라진 것만으로는 폐지로 보지 않는다. `UPDATE`는 규정 파일 필드 아래의 JSON Pointer(`/parameters/maxDays` 등)마다 `before`·`after`를 둔다. 성분군 delta도 op별 모양이 같고(`ADD`의 `after`·`REMOVE`의 `before`는 성분군 파일 전체, `replacedBy`는 대체 성분군 ID), `UPDATE`는 구성원 목록 전체(`/ingredients`)나 구성원 하나(`/ingredients/<순번>`)만 가리킨다. 구성원을 더하거나 빼는 변경은 `/ingredients`의 이전 목록 전체와 새 목록 전체로 적는다.
- **새 규정의 시행일(#326):** `ADD` 후보 규정의 `effectiveFrom`은 delta의 `effectiveDate`와 같아야 한다. 승인 판정(`admit`)이 시행일을 정하면 후보 규정의 `effectiveFrom`도 같은 일자로 맞춘다. 성분군 파일에는 시행일이 없다.
- **근거(`evidence`):** 하나 이상. `sourceId`는 BE 출처 ID(`source/catalog.json`) 중 변경 점검기가 원문 스냅샷을 모으는 출처([ADR-0011](../docs/adr/0011-be-owns-source-records.md)), `snapshotSha256`은 내려받은 원문의 SHA-256, `locator`는 `line:<n>`·`line:<n>-<m>`(정규화한 본문 줄, 1부터)이나 `row:<key>`(표 행)다. 후보 규정 안의 `evidence[].sourceId`도 같은 BE 출처 ID이고, 원문 스냅샷이 있는 승인된 출처여야 한다. 주소로 출처를 맞추지 않는다. 예전 점검기 출처 ID(예: `ncd-application-en`)로 적은 근거는 `ai/checker/sources.toml`의 `[former_ids]`로 지금 ID로 옮겨 원문 스냅샷을 찾는다.
- **시행일(#325, [ADR-0012](../docs/adr/0012-effective-date-from-source-update-date.md)):** 시행일은 근거 출처 문서의 업데이트 일자 중 가장 늦은 것이다. `effectiveDateStatus`는 고른 근거로 `SOURCE_TEXT_DATE`(원문에 적힌 개정·갱신 일자나 표의 판 날짜), `SOURCE_METADATA_DATE`(HTTP `Last-Modified`, HTML `<meta>` 수정 일자, PDF `ModDate`), `SNAPSHOT_COLLECTED_DATE`(원문 스냅샷 수집 시점)이고, 선택 필드 `effectiveDateReason`에 고른 일자와 근거를 적는다. `CONFIRMED`는 사람이 원문으로 확인한 시행일이다. `UNVERIFIED`(확인하지 않은 날짜)와 `UNKNOWN`(불명, `effectiveDate`가 `null`)은 근거로 정하기 전 값이며 AI의 승인 판정(`admit`)이 덮어쓴다. 더하기만 한 변경이라 `contractVersion`은 `2.0.0`이다(fixture `delta/valid/update-source-dated.json`).
- **JSON Schema 밖의 검사:** AI의 승인 판정(`ai/patcher/admission.py`의 `admit`)이 더 본다. 근거 발췌가 가리킨 원문 스냅샷의 위치에서 찾아지지 않거나(점검기 저장소의 지금 판과 `history/`에서 해시로 찾는다), `beforeRuleRef`가 `<jurisdiction>`·`<targetRuleId>`와(성분군 delta면 `beforeGroupRef`가 `<targetGroupId>`와) 맞지 않거나, `ADD` 후보 규정의 `effectiveFrom`이 `effectiveDate`와 다르거나, `UPDATE`가 같은 경로를 두 번 바꾸거나, 근거로 정한 시행일(`SOURCE_*`·`SNAPSHOT_COLLECTED_DATE`)이 원문 스냅샷으로 다시 계산한 일자·근거와 다르거나 사유가 없으면 무효다. 미해결 질문(`unresolvedQuestions`)이 있거나 가상(`hypothetical`)이면 승인 가능이 될 수 없다(판정 `BLOCKED`). 시행일은 승인을 막지 않는다.
- **점검 결과에서 만들기:** `deltas_from_check_result`가 점검 결과의 `changes`를 규칙 행 ID `<규정 ID>:<성분>`으로 규정 파일에 되짚어 Delta v2로 바꾸고, 같은 규정의 변경은 하나로 묶는다. 공식 표에 새로 생긴 행(`row:` 근거)의 성분이 같은 출처를 근거로 하는 성분군 규정(같은 나라·방향·규칙 유형이고 대상이 성분군인 규정, 기준 값이 있는 규칙 유형 제외)에 해당하면 새 규정 대신 그 성분군 파일에 구성원을 더하는 `UPDATE` delta를 만들고, 같은 성분군의 새 구성원은 하나로 묶는다(#326. 예: 마약단속부 규제 약물 목록의 새 N 행 → `jp-narcotics`). 그 성분군을 다른 규정도 쓰면 미해결 질문을 단다. 규정 파일로 옮길 수 없는 변경(정책 원본에 없는 규정, 원문 스냅샷에서 찾지 못한 인용, 폐지 근거 없는 `REMOVE`, 이미 구성원인 성분, 값이 모자란 `ADD` 등)은 사람 확인 필요로 넘긴다. 표에서 행이 사라진 것만으로는 성분군에서 구성원을 빼지 않는다. 만든 delta의 시행일은 근거 출처 문서의 업데이트 일자로 정한다.
- **승인 판정(#340):** `admit(delta, store, base, commit=...)`가 delta 하나의 승인 판정(`Admission`)을 돌려준다. 정해진 순서로 시행일을 정하고, 처음 걸린 것이 판정이 된다: 기준 커밋이 다르면 `STALE`, 판정 엔진에 없는 `ruleType`의 새 규정이면 `CODE`, 계약·의미 검사 오류면 `INVALID`, 미해결 질문·가상이거나 기준 커밋 사본에 적용할 수 없으면 `BLOCKED`, capability 목록에 맞지 않으면 `UNSUPPORTED`, 아니면 `APPROVABLE`이다. 원문 스냅샷은 판정 하나 동안 (출처, 원문 해시)마다 한 번만 읽는다.
- **규제 영역(#340):** 점검 결과에서 만든 delta의 `regulatoryArea`는 근거 출처의 영역(규제 지식 레지스트리의 `areas`)이다. 영역이 둘 이상인 출처는 바꾸는 규정(UPDATE면 그 규정, 성분군 구성원 추가면 그 성분군을 쓰는 규정들, ADD면 같은 나라·규칙 유형이고 같은 출처를 근거로 하는 기존 규정들)이 근거로 쓰는 출처들의 영역이 모두 겹치는 하나로 고르고, 고르지 못하면 미해결 질문을 더해 사람 확인 필요로 넘긴다.
- **정책 원본에 적용하기(#288):** `ai/patcher/delta_apply.py`의 `apply_delta`가 승인 판정이 승인 가능인 delta만 기준 커밋(`basePolicyCommit`)의 저장소 사본에 적용해 DATA 수정안(바뀐 규정 파일과 `git apply`로 적용할 수 있는 diff)을 만든다. 실제 저장소 작업 트리에는 쓰지 않는다. 기준 커밋의 값과 `before`가 다르면(ADD면 파일이 이미 있으면, REMOVE면 파일 전체가 다르면, 성분군 구성원 변경이면 구성원 목록 전체가 다르면) 적용하지 않고 사람 확인 필요(`ESCALATED`)로 넘긴다. UPDATE는 DATA 허용 경로(`/parameters`, `/effectiveFrom`, `/effectiveTo`, `/target/ingredients`, `/target/ingredientGroup`, `/evidence`, `/nextActions`와 그 아래)만 바꿀 수 있고, 규칙 유형·방향·적용 대상 유형을 바꾸는 delta는 거절한다(사람 확인 필요). 바뀐 규정 파일은 먼저 기준 커밋의 판정 엔진 capability 목록(`capabilities/rule-types.json`)으로 규칙 유형·적용 대상 유형·`parameters` 모양을 보고, 적용한 사본은 격리 검증 샌드박스(`RepoRunner`)에서 정책 적재 검증(`parsePolicyFiles`: 규정 스키마, 규칙 유형별 `parameters` 모양, 출처·성분군 참조)과 BE 정책 시험을 거쳐 검증 통과(`VALIDATED`)나 검증 실패(`FAILED`)가 된다. 성분군 delta도 같은 흐름이다. capability 목록 검사는 규정 파일에만 하고, 바뀐 성분군을 쓰는 규정은 정책 적재 검증과 BE 정책 시험이 본다. 같은 구성원이 두 번 들어가는 성분군은 적용하지 않는다(사람 확인 필요).
- **fixture:** BE 시험(`be/tests/contracts.test.ts`)이 Zod와 생성한 JSON Schema로, AI 시험(`ai/tests/test_delta_v2.py`)이 생성한 JSON Schema로 같은 fixture를 검증한다.

## 판정 엔진 capability 목록 (`capabilities/`, #268)

판정 엔진이 지원하는 규칙 유형(`ruleType`)의 목록이다. 원본은 BE 규칙 handler 목록(`be/src/policies/rule-handlers.ts`)이고, `capabilities/rule-types.json`은 판정 계약과 같은 명령(`pnpm run contracts:generate`)으로 만드는 생성물이다. JSON Schema가 아니라 데이터 파일이라 `$id`가 없다.

| 필드              | 내용                                                                                                                       |
| :---------------- | :------------------------------------------------------------------------------------------------------------------------- |
| `ruleType`        | 규칙 유형 이름(정책 원본의 `ruleType`과 같다)                                                                              |
| `description`     | 무엇을 판정하는지 한두 문장(한국어). handler descriptor의 `description`                                                    |
| `acceptedTargets` | 받는 규정 적용 대상 유형(`ALL`, `INGREDIENTS`, `MEDICATION_CLASS`, `DESTINATION_CLASS`)                                    |
| `parameters`      | 파라미터 JSON Schema(Draft 2020-12). handler의 Zod 파라미터 스키마에서 만든다                                              |
| `possibleInputs`  | 파라미터에 따라 요구할 수 있는 입력 전체(Input Registry의 필드 ID, 예: `medication.quantity`). 실제 필요 입력은 이 중 일부 |

- **검사:** `pnpm run contracts:check`가 handler 목록에서 다시 만든 결과와 비교한다. BE 시험(`be/tests/contracts.test.ts`)은 파라미터 JSON Schema가 Zod 스키마와 같은 값을 받는지, `be/tests/rule-handlers.test.ts`는 필요 입력이 `possibleInputs` 안에 있는지 본다.
- **소비자:** AI 변경 점검기(`ai/checker/capabilities.py`)가 분류 프롬프트의 조건 유형과 설명, 규칙 행 검사의 조건 유형 목록을 이 파일에서 만든다. 점검기의 조건 유형은 `ruleType` 그대로이고, 어느 `ruleType`으로도 나타낼 수 없는 조건(서류·제형 조건 등)은 엔진에 없는 유형(`NOT_IN_ENGINE`)으로 분류해 사람 확인 필요로 보낸다. 규칙 유형이 더해지거나 빠지면 점검기 시험(`ai/tests/test_capabilities.py`)이 실패하므로 점검기도 함께 고친다.

## 출처 레코드와 출처 목록 (`source/`, #324)

모든 공식 출처와 참조 자료의 레코드다. 원본은 BE의 출처 레코드(`data/policies/sources/<출처 ID>.json`)이고, BE Zod(`be/src/dto/source-record.dto.ts`)로 검증한다. 이 폴더의 파일은 판정 계약과 같은 명령(`pnpm run contracts:generate`)으로 만드는 생성물이다([ADR-0011](../docs/adr/0011-be-owns-source-records.md)).

| 파일                                      | `$id`                               | 원본                                                   |
| :---------------------------------------- | :---------------------------------- | :----------------------------------------------------- |
| `source/record.schema.json`               | `urn:yakgwa:contract:source:record` | `sourceRecord`                                         |
| `source/catalog.json`                     | 없음(데이터 파일)                   | `data/policies/sources/*.json`을 `sourceRecord`로 검증 |
| `source/fixtures/record/{valid,invalid}/` | 계약을 지키는·어기는 공통 fixture   |                                                        |

| 필드           | 내용                                                                                                  |
| :------------- | :---------------------------------------------------------------------------------------------------- |
| `id`           | 출처 ID(파일 이름). 점검기, 규제 지식 레지스트리, Delta v2, 연구 에이전트가 모두 이 ID를 쓴다         |
| `authority`    | 문서를 낸 기관                                                                                        |
| `url`          | HTTPS 주소. 한 주소에는 출처 ID가 하나다                                                              |
| `jurisdiction` | 관할 나라 코드. 국제 참조 자료는 `null`                                                               |
| `kind`         | `HTML` 또는 `PDF`. 변경 점검기가 본문을 읽는 방식                                                     |
| `language`     | `ja`·`en`·`ko`                                                                                        |
| `snapshot`     | 원문 스냅샷(해시, 확인 시각, 위치). 있으면 규정의 근거가 될 수 있는 승인된 출처, `null`이면 참조 출처 |

- **소비자:** 변경 점검기(`ai/checker/config.py`)가 `sources.toml`의 BE 출처 ID에 주소·관할·형식을 채운다. AI는 출처 directory(`ai/checker/source_directory.py`)로 출처 레코드·수집 설정·레지스트리의 규제 영역을 출처 ID 하나로 찾는다. `sources.toml`에는 수집 설정만 있고, 출처 목록에 없는 ID나 BE가 정하는 필드를 적으면 읽기가 실패한다. 연구 에이전트의 공식 host allowlist는 관할이 있는 출처의 주소 host다. 규제 지식 레지스트리(`reference/regulation/`)는 이 ID로 문서의 성격·관계만 적는다.
- **검사:** `pnpm run contracts:check`가 출처 레코드에서 다시 만든 결과와 비교한다. BE 시험(`be/tests/contracts.test.ts`)은 출처 목록의 항목과 fixture를 Zod와 JSON Schema로 검증하고, AI 시험(`ai/tests/test_source_catalog.py`, `ai/tests/test_regulation_reference.py`)은 AI가 쓰는 출처 ID가 모두 출처 목록에 있는지 본다.
- **예전 점검기 출처 ID:** `ai/checker/sources.toml`의 `[former_ids]` 한 곳에서 지금 BE 출처 ID로 옮긴다. 원문 스냅샷 폴더(`data/snapshots/<예전 ID>/`), 점검 결과, Delta v2 근거, 유지보수 요청의 `source_ids`, `examples/`의 예전 결과는 예전 ID 그대로 읽힌다.

## 아직 없는 것

- AI가 `BE_INTERNAL_URL`로 진행 상황과 결과를 보내기, 재검증, 원문 스냅샷 조회: 3단계(#26). `snapshots`는 공식 출처 점검 입력(#291)에서만 채우고, 계약 예시(시험 시나리오)는 빈 배열이다.
- `base_commit`: 대상이 Git에 커밋된 그대로일 때만 채운다. 데모 판단 엔진은 아직 커밋되지 않아 `null`이고, 기준은 `base_fingerprint`다.
- `base_release`: BE가 기준 `PolicyRelease`를 알려 줄 때 채운다. 지금은 `null`이다.
