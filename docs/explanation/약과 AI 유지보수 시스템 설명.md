# 약과 AI 유지보수 시스템 설명

2026-12-08

**한 줄 요약:** 약과의 판정은 언제나 코드로 된 결정론적 판단 엔진이 내리고, AI는 여행자에게 답하지 않는다. AI는 그 규칙을 최신으로 유지한다. 공식 출처를 지켜보다가 규정 변경을 찾아 검증한 수정안을 만들고, 사람이 승인한다.

```mermaid
flowchart LR
  A["공식 출처<br/>일본: 웹 페이지 4개, PDF 2개 (총 6개)"] --> B["변경 점검기<br/>ai/checker"]
  B -->|점검 결과 / Delta v2| C["Agentic 유지보수 하네스<br/>ai/patcher + ai/researcher + Docker"]
  C --> D["변경 보고서 · 수정안"]
  D --> E["사람이 승인<br/>HITL 승인 게이트"]
  E --> F["BE의 반영 작업"]
```

## 1. 변경 점검기 (`ai/checker`): 규정 변경을 찾는다

- 공식 출처 레코드(`data/policies/sources/<출처 ID>.json`)는 BE가 소유하고, AI는 생성물 `contracts/source/catalog.json`을 읽어 BE 출처 ID만 쓴다([ADR-0011](../adr/0011-be-owns-source-records.md)). `ai/checker/sources.toml`에는 그중 수집할 일본 공식 출처 6개(웹 페이지 4개: 후생노동성 개인 수입 안내 영문·일문, 마약단속부 안내 영문·일문 / PDF 2개: 규제 약물 목록, 향정신약 휴대 총량 표)의 BE 출처 ID와 수집 설정만 적는다. 날짜나 페이지 배치 같은 잡음은 무시하고 원문 스냅샷으로 남긴다.
- 출처마다 이전 원문 스냅샷과 비교한다. 웹 페이지는 줄 단위 차이를, PDF 표는 행 단위 차이를 보며, 표의 행은 실제 정책 원본(`data/policies/`)의 현재 규칙과도 대조한다.
- 바뀐 구간만 공용 LLM 클라이언트(`ai/llm/`, `LlmSettings`)로 보낸다. 공급자는 `nvidia`·`openrouter`·`openai`를 지원하며 기본(`auto`)은 NVIDIA API의 Nemotron(예비로 OpenRouter의 ERNIE)이고 `openai`는 유료라 명시적으로 골라야 한다. 실행당 비용 한도(`MAX_COST_USD`, 기본 1.00달러)와 API별 하루 요청 한도로 비용·호출을 통제하고, 시스템 프롬프트는 `ai/prompts/*.txt`에서 읽는다.
- 분류할 조건 유형은 BE 규칙 handler에서 생성한 판정 엔진 capability 목록(`contracts/capabilities/rule-types.json`, #268)을 그대로 쓴다. 어느 `ruleType`으로도 나타낼 수 없는 조건은 **엔진에 없는 유형**(`NOT_IN_ENGINE`)으로 분류해 사람 확인 필요로 넘긴다.
- 코드가 모델의 답을 다시 확인한다. 인용한 문장이 바뀐 원문에 글자 그대로 있어야 하며, 규칙 삭제, 자기모순(`LLM_INCONSISTENT`), 단위가 붙은 숫자 변경(`NUMBERS_CHANGED`), 금지·허가 표현이나 규제 대상 이름 변경(`RULE_TERMS_CHANGED`, #213)은 모델이 "규칙 변경 아님"이라 답해도 믿지 않고 사람 확인 필요로 보낸다.
- 걸러 낸 구간(`llm_dismissed`) 중 일부에는 확인용 표본 표시(`sample: true`, 기본 3개, 환경 변수 `AI_DISMISSED_SAMPLE_SIZE`, #369)를 붙여 사람이 사후 점검할 수 있게 한다.
- 결과는 **점검 결과**(JSON)다. 규칙 변경(`changes`), 사람이 볼 항목(`needs_review`), 걸러 낸 잡음(`llm_dismissed`), 확인하지 못한 출처 경고(`source_alerts`)를 담는다.
- 실제 보관본 11쌍(바뀐 구간 49곳, 규정 변경 8곳)으로 평가했다. 2026-12-03 NVIDIA Nemotron 실행에서 규정 변경 8건을 모두 찾고 잡음 31건을 모두 걸러 냈으며(당시 사람이 볼 구간 20%), `#213`·`#268` 규칙을 반영한 재채점(`ai/evaluation/results/*.md`)에서도 규정 변경 8/8·잡음 31/31을 유지했다(사람이 볼 구간 약 24.5%).

## 2. Agentic 유지보수 하네스 (`ai/patcher`, `ai/researcher`): 수정안을 만들고 검증한다

유지보수 실행은 **실제 BE 대상**(`target: backend`)과 **데모 대상**(`target: demo`)으로 나뉜다.

### 실제 BE 대상 (`target: backend`, `purpose: operation`)

실제 정책 원본(`data/policies/`)에 반영할 수정안을 만드는 운영 경로다(`ai/patcher/backend.py`). 기준 커밋(`base_commit`)의 저장소 사본만 읽고 작업 트리는 건드리지 않는다.

- **DATA 수정안과 사람 확인 필요(#271):** 공식 출처 점검(`official_sources`), 점검 결과(`check_result`), Delta v2(`deltas_v2`)를 받아 규정 파일(`data/policies/regulations/`)과 성분군 파일(`data/policies/ingredient-groups/`) 단위의 DATA 수정안만 만든다. 기준 커밋의 capability 목록에 없는 규칙 유형이 필요한 변경(CODE 경로)은 코드를 자동 생성하지 않고 **사람 확인 필요**(`ESCALATED`)로 넘긴다.
- **시행일 결정([ADR-0012](../adr/0012-effective-date-from-source-update-date.md)):** 시행일이 확인되지 않았거나(`UNVERIFIED`) 불명(`UNKNOWN`)인 delta는 근거 출처 문서의 업데이트 일자(원문 일자 → 문서 메타데이터 → 수집 시점 중 가장 늦은 일자)로 정한다. 연구 에이전트가 작성한 delta(`model_authored=True`)는 상태와 무관하게 근거 출처 업데이트 일자로 덮어쓴다.
- **연구 에이전트(`ai/researcher/`, #293·#294):** 요청에 `options.research: true`를 켠 경우에만 동작한다. 자동으로 Delta v2로 옮기지 못한 항목(CODE 경로 제외)이나 의미 검사 실패 항목을 읽기 전용 도구(규제 지식, 원문 스냅샷, 기준 커밋 규정·성분 해석, 격리 판정 비교, 허용 공식 host 웹 조회)로 조사해 승인 판정을 통과하는 Delta v2를 내거나 까닭·누락 정보를 붙여 사람 확인 필요로 넘긴다.
- **격리 검증(`RepoRunner`, #289):** 네트워크와 비밀값이 없는 일회용 Docker 컨테이너(`yakgwa-repo-runner`)에서 서식, Prisma Client 생성, BE 타입 검사, 정책 적재 검증(`parsePolicyFiles`, DB 쓰기 없음), BE 정책 시험(`test:policy` 범위)을 실행한다.
- **대표 입력 판정 비교(`options.assessment_impact`, #323):** 요청에 `options.assessment_impact: true`를 켜면 검증 통과한 수정안을 격리 판정 실행기(`RepoSimulator`)로 실제 BE 판단 엔진(MySQL 없이 실행)에 넣어 기준·수정안 정책의 대표 입력 판정 변화를 Shadow Impact Diff(`impact`)로 보고한다.
- **재검증(`revalidation`, #190):** 승인 전에 기준 커밋이 바뀐 수정안은 모델과 연구 에이전트를 부르지 않고 `ai/core/patch_apply.py`로 이전 수정안의 `patch.diff`를 새 기준 커밋 사본에 `git apply`로 적용한 뒤 `RepoRunner`로 다시 검증한다. 충돌이 나면 충돌한 파일을 적어 사람 확인 필요(`ESCALATED`)로 끝낸다.

### 데모 대상 (`target: demo`, `purpose: demo`)

시연용 판단 엔진(`ai/demo-target/`)에서 시험 시나리오(DATA·CODE 패치 및 독립 정답 평가)를 재현·평가하는 경로다(`ai/patcher/harness.py`).

| 처리 경로      | 언제                                                                          | 하는 일                                                                                                                 |
| :------------- | :---------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------- |
| 데이터 수정    | 값이 바뀌거나 의약품이 추가될 때                                              | 코드가 정책 데이터(JSON)를 고친다. 모델은 쓰지 않는다. 시행일이 있는 변경은 옛 규칙을 전날까지로 닫고 새 규칙을 더한다. |
| 코드 수정      | 판단 엔진이 새 규칙을 표현하지 못할 때                                        | 모델이 새 조건 처리기와 그 테스트를 쓴다. 금지된 코드가 없는지 먼저 검사하고, 검증 실패 내용을 받아 최대 3번 시도한다.  |
| 사람 확인 필요 | 정보 부족, 출처 충돌, 판단 엔진이 받지 않는 값, 규칙 삭제, 확인하지 못한 출처 | 아무것도 바꾸지 않고, 까닭을 변경 보고서에 적는다.                                                                      |
| 변경 없음      | 문구만 바뀌었을 때                                                            | 아무것도 하지 않는다.                                                                                                   |

데모 대상 수정안은 일회용 Docker 컨테이너(`DockerRunner`, `yakgwa-runner`)에서 기준 검증 → 서식·타입·대표 입력 14개(+ 경계 사례) 판정 비교 → Vitest 시험 순서로 검증하고, **독립 정답 평가 테스트**(모델에게 보여 주지 않는 기대 판정)가 있으면 읽기 전용으로 따로 실행해 하나라도 틀리면 검증 실패(`FAILED`)로 처리한다.

### 실행 결과와 승인 가능(`approvable`)

실행은 다음 중 하나로 끝난다. 실행 오류는 실행 결과가 아니라, 실행이 끝까지 가지 못한 상태다.

| 결과                         | 뜻                                                                          | 남는 것                            |
| :--------------------------- | :-------------------------------------------------------------------------- | :--------------------------------- |
| `VALIDATED` (검증 통과)      | 모든 검사를 통과했다                                                        | 수정안(diff + JSON)과 변경 보고서  |
| `FAILED` (검증 실패)         | 검증 또는 독립 정답 평가에서 틀렸다                                         | 수정안과 변경 보고서               |
| `ESCALATED` (사람 확인 필요) | 사람에게 넘긴 변경만 있다                                                   | 변경 보고서만                      |
| `NO_CHANGE` (변경 없음)      | 바꿀 것이 없다                                                              | 변경 보고서만                      |
| `ERROR` (실행 오류)          | 샌드박스 없음, 기준 검증 실패, 15분 제한 초과 등으로 끝까지 실행하지 못했다 | 없음. 환경을 고친 뒤 다시 실행한다 |

API 실행에서 **승인 가능**(`approvable`)은 **실제 BE 대상(`target: backend`)의 운영 요청(`purpose: operation`)에서 검증 통과(`VALIDATED`)한 수정안**일 때만 참이며, 데모 대상과 시연 요청의 수정안은 항상 거짓이다. 관리자 웹은 `approvable`이 참일 때만 승인 버튼을 연다. 하네스는 커밋, 푸시, 머지, 배포를 하지 않는다.

## 3. 유지보수 실행 API: BE가 실행을 시작하는 방법

`uv run python -m api`로 띄운다(내부망 전용, 포트 `AI_PORT`, 기본 8000). 모든 요청은 `x-internal-token` 헤더에 BE와 같은 `AI_INTERNAL_TOKEN` 값을 담아야 한다.

| 요청                                   | 돌려주는 것                                                                                                                                                                                |
| :------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /runs`                           | 202와 유지보수 실행. 실행은 따로 띄운 프로세스(`api/worker.py`)에서 이어진다. 입력은 6종(`scenario`, `official_sources`, `check_result`, `deltas`, `deltas_v2`, `revalidation`) 중 하나다. |
| `GET /runs/{run_id}`                   | 실행 상태, 현재 단계, 단계별 이벤트, 실행 결과, `approvable`, `purpose`, `target`, `base_commit`, `base_fingerprint`, `delta_results`                                                      |
| `GET /runs/{run_id}/report`            | 변경 보고서(Markdown). 끝난 실행마다 있다                                                                                                                                                  |
| `GET /runs/{run_id}/proposal`, `/diff` | 수정안과 그 diff. `VALIDATED`나 `FAILED`일 때만 있다                                                                                                                                       |
| `GET /snapshots/{sha256}`              | 보관된 원문 스냅샷(HTML·PDF) 읽기 전용 조회(해시 검증, `X-Content-Type-Options: nosniff`, HTML은 `Content-Security-Policy: sandbox`)                                                       |
| `GET /health`, `GET /scenarios`        | 연결 점검, 시험 시나리오 목록                                                                                                                                                              |

- **BE 내부 알림과 산출물 저장(#187, #387, #388):** `BE_INTERNAL_URL`이 설정되어 있으면 `api/notify.py`의 `RunNotifier`가 실행 접수·단계 전환·종료 시 BE의 `POST /internal/maintenance-runs/notifications`로 `{run_id, status}` 신호를 별도 스레드에서 전송하고 실패 시 백오프로 재시도한다. BE는 신호를 받으면 `GET /runs/{run_id}`와 산출물 경로(`/report`, `/proposal`, `/diff`, 미보유 원문 스냅샷 `/snapshots/{sha256}`)를 조회·검증해 DB에 저장한다. 알림이 끊겨도 BE가 실행 ID 조회로 따라잡는다.
- **보관본 재생 모드(#370, #376):** 서버 환경 변수 `YAKGWA_COLLECT_MODE=replay`, `YAKGWA_REPLAY_DIR`, `YAKGWA_SNAPSHOT_DIR`를 설정하면 `official_sources` 운영 흐름 그대로 공식 URL 대신 로컬 보관본을 재생해 검증할 수 있다(요청 본문으로는 바꿀 수 없다).
- 한 번에 한 실행만 받는다(아니면 `409`). 실행마다 제한 시간은 15분이다. 하네스가 끝나거나 다시 시작하면 남은 실행 프로세스와 검증 컨테이너를 멈춘다. 요청과 응답의 형식은 [`contracts/README.md`](../../contracts/README.md)에 있다.

## 4. 그 밖의 구성

- `contracts/`: 기존 유지보수 계약 JSON Schema 6개(`PatchRequest`, `CheckResult`, `MaintenanceRun`, `RegulationDelta`, `ValidationResult`, `ChangeProposal`)와 시나리오 7개의 실행 예시(`examples/`), 그리고 BE Zod에서 생성하는 판정 계약(`assessment/`), Delta v2(`regulation/delta.schema.json`), 판정 엔진 capability 목록(`capabilities/rule-types.json`), 출처 레코드·목록(`source/`).
- `ai/demo-target`: 실제 BE가 구축된 뒤에도 시험 시나리오(DATA·CODE 패치 및 독립 정답 평가)를 재현·평가하는 데 쓰는 데모 대상(조건 유형 7개, 일본 시연 규칙 20개, Vitest 29개).
- `ai/` 패키지 구조: 실행 API(`api/`), 변경 점검기(`checker/`), 공용 층(`core/`), 공용 LLM 클라이언트·스케줄러(`llm/`), 패치 하네스(`patcher/`), 연구 에이전트(`researcher/`), Docker 검증 이미지·스크립트(`runner/`), 시스템 프롬프트(`prompts/`), 변경 탐지 정확도 평가(`evaluation/`).
- `ai/tests`: 자동 테스트 880개. 기본 `uv run pytest`는 가짜 모델·대역으로 돌고 Docker 시험을 건너뛰며, 실제 컨테이너 검증은 `-m docker`(데모 검증 이미지)와 `-m repo_runner`(`YAKGWA_REQUIRE_REPO_RUNNER=1`, 실제 저장소 검증 이미지)로 요청할 때만 실행한다.

## 5. 시험 시나리오 (데모 대상)

| 시나리오                                                   | 처리 경로      | 예시 결과              |
| :--------------------------------------------------------- | :------------- | :--------------------- |
| S1 신규 의약품 추가\*                                      | 데이터 수정    | `VALIDATED`, 승인 불가 |
| S2 기존 허용 기준 변경(시행일부터 30일분 → 15일분)\*       | 데이터 수정    | `VALIDATED`, 승인 불가 |
| S3 새로운 판단 조건(발행 3개월 이내 진단서)                | 코드 수정      | `VALIDATED`, 승인 불가 |
| S3b 체류 기간이 필요한 새 조건(판단 엔진이 받지 않는 값)\* | 사람 확인 필요 | `ESCALATED`            |
| S4 정보 부족                                               | 사람 확인 필요 | `ESCALATED`            |
| S6 공식 자료 충돌                                          | 사람 확인 필요 | `ESCALATED`            |
| S7 의미 없는 문서 변경                                     | 변경 없음      | `NO_CHANGE`            |

데모 대상 시연 요청의 수정안은 실제 BE 대상 운영 요청이 아니므로 모두 승인 불가(`approvable: false`)다. \* 표시는 시험용으로 만든 가상 규칙 시나리오다.

## 6. 안전한 이유

- 판정은 모델이 아니라 결정론적 판단 엔진이 내린다.
- 모델은 변경 분류, 연구 도구 호출, 또는(데모 대상에서) 처리기 하나와 그 테스트 작성만 맡고, 모델이 만든 산출물은 모두 코드가 계약·근거·정적 규칙으로 검사한다.
- **실제 BE 검증과 데모 독립 정답 평가:** 실제 BE 대상 수정안은 격리 검증 샌드박스(`RepoRunner`)에서 정책 적재 검증(`parsePolicyFiles`)·BE 정책 시험과 격리 판정 비교(`RepoSimulator`)를 거친다. 데모 대상의 코드 패치 시나리오는 모델이 보지 못한 **독립 정답 평가 테스트**가 마지막 관문이다([ADR-0007](../adr/0007-container-sandbox-and-answer-key-gate.md)). S3b에서 모델이 체류 기간 대신 며칠분(`supplyDays`)을 써서 자기 테스트를 통과한 적이 있는데, 독립 정답이 그런 수정안을 검증 실패로 만든다.
- 모든 변경은 사람이 승인한다. AI에는 머지·배포 권한이 없다([ADR-0005](../adr/0005-web-policy-release-and-recovery.md)).
- 비용과 호출 폭주는 `MAX_COST_USD`(실행당 비용 상한, 기본 1.00달러)와 API별 하루 요청 한도로 막는다. NVIDIA 체험판 키는 시험·평가용이며, 실제 운영에는 유료 모델 경로가 필요하다.

## 7. 진행 상황 (2026-12-08 기준)

- **완료:**
  - 변경 점검기(`ai/checker`), 패치 하네스(`ai/patcher`), 유지보수 실행 API(`ai/api`) 구축 및 패키지 계층 분리(`ai/core/`, `ai/llm/`, `ai/prompts/`).
  - BE Zod 기반 공유 계약 생성(판정 계약, Delta v2, capability 목록 #268, 출처 레코드·목록 ADR-0011)과 `RULE_TERMS_CHANGED`(#213)·확인용 표본 추출(#369).
  - 실제 BE 대상 유지보수 실행(`target: backend`, #290), 공식 출처 점검 입력(#291), 기준 커밋 사본 검증(#189), 재검증(#190), ADR-0012 시행일 결정(#325), 연구 에이전트(`ai/researcher/`, #293·#294), 격리 판정 비교(`options.assessment_impact`, #323).
  - BE–AI 내부 알림 연동(#187), 원문 스냅샷 조회(#186), BE의 유지보수 실행 상태·산출물 저장(#387, #388), 보관본 재생 모드(#370·#376) 및 BE–AI 보관본 재생 E2E 검증(#389).
- **남은 과제:**
  - 실제 BE 대상의 독립 정답 평가(`RepoRunner.evaluate`, #296) 및 보관본 재생 정답표 확장(#371).
  - 튜닝에 쓰지 않은 보고용 시험 시나리오·정답표 보강과 반복 실행(k=3) 평가.
  - 운영용 유료 LLM 경로 확정 및 일본 외 타 국가 공식 출처 확장.

## 더 읽을 것

- 용어: [`GLOSSARY.md`](../../GLOSSARY.md)의 "유지보수 실행과 수정안", "검증과 판정 비교"
- 변경 점검기: [`ai/README.md`](../../ai/README.md)
- 유지보수 하네스와 시나리오 결과: [`ai/patcher/README.md`](../../ai/patcher/README.md)
- 공유 계약과 실행 API: [`contracts/README.md`](../../contracts/README.md)
- 명세: [#26](https://github.com/WooDDANG/yakgwa/issues/26)(유지보수 실행의 AI 흐름과 BE 연동)
