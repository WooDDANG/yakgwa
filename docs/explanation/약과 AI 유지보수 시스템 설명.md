# 약과 AI 유지보수 시스템 설명

2026-12-10

**한 줄 요약:** 약과의 판정은 언제나 코드로 된 결정론적 판단 엔진이 내리고, AI는 여행자에게 답하지 않는다. AI는 그 규칙을 최신으로 유지한다. 공식 출처를 지켜보다가 규정 변경을 찾고, 백엔드 규칙 구성과 설계 기록을 기준으로 수정 갈래를 분류한 뒤 격리 검증과 독립 정답 관문을 통과한 수정안을 만들고, 사람이 승인한다.

```mermaid
flowchart LR
  A["공식 출처<br/>일본: 웹 페이지 4개, PDF 2개 (총 6개)"] --> B["변경 점검기 · 출처 점검 내역<br/>ai/checker"]
  B -->|점검 결과 / 표준 로직 갈래| C["Agentic 유지보수 하네스<br/>ai/patcher + ai/researcher + Docker + 독립 정답"]
  C --> D["출처 점검 내역 · 변경 보고서 · 수정안 · PR 본문"]
  D --> E["사람이 승인<br/>HITL 승인 게이트"]
  E --> F["BE의 반영 작업"]
```

## 1. 변경 점검기 (`ai/checker`): 규정 변경을 찾고 출처 점검 내역을 만든다

- 공식 출처 레코드(`data/policies/sources/<출처 ID>.json`, 30개)는 BE가 소유하고, AI는 생성물 `contracts/source/catalog.json`을 읽어 BE 출처 ID만 쓴다([ADR-0011](../adr/0011-be-owns-source-records.md)). `ai/checker/sources.toml`에는 그중 수집할 일본 공식 출처 6개(웹 페이지 4개: 후생노동성 개인 수입 안내 영문·일문, 마약단속부 안내 영문·일문 / PDF 2개: 규제 약물 목록, 향정신약 휴대 총량 표)의 BE 출처 ID와 수집 설정만 적는다. 날짜나 페이지 배치 같은 잡음은 무시하고 원문 스냅샷으로 남긴다.
- 출처마다 이전 원문 스냅샷과 비교한다. 웹 페이지는 줄 단위 차이를, PDF 표는 행 단위 차이를 보며, 표의 행은 실제 정책 원본(`data/policies/`)의 현재 규칙과도 대조한다.
- 바뀐 구간만 공용 LLM 클라이언트(`ai/llm/`, `LlmSettings`)로 보낸다. 공급자는 `nvidia`·`openrouter`·`openai`를 지원하며 기본(`auto`)은 NVIDIA API의 Nemotron(예비로 OpenRouter의 Muse Ember)이고 `openai`는 유료라 명시적으로 골라야 한다. 실행당 비용 한도(`MAX_COST_USD`, 기본 1.00달러)와 API별 하루 요청 한도로 비용·호출을 통제하고, 시스템 프롬프트는 `ai/prompts/*.txt`에서 읽는다.
- 분류할 조건 유형은 BE 규칙 handler(8종)에서 생성한 판정 엔진 capability 목록(`contracts/capabilities/rule-types.json`, #268)을 그대로 쓴다. 어느 `ruleType`으로도 나타낼 수 없는 조건은 **엔진에 없는 유형**(`NOT_IN_ENGINE`)으로 분류해 사람 확인 필요로 넘긴다.
- 코드가 모델의 답을 다시 확인한다. 인용한 문장이 바뀐 원문에 글자 그대로 있어야 하며, 규칙 삭제, 자기모순(`LLM_INCONSISTENT`), 단위가 붙은 숫자 변경(`NUMBERS_CHANGED`), 금지·허가 표현이나 규제 대상 이름 변경(`RULE_TERMS_CHANGED`, #213)은 모델이 "규칙 변경 아님"이라 답해도 믿지 않고 사람 확인 필요로 보낸다.
- 걸러 낸 구간(`llm_dismissed`) 중 일부에는 확인용 표본 표시(`sample: true`, 기본 3개, 환경 변수 `AI_DISMISSED_SAMPLE_SIZE`, #369)를 붙여 사람이 사후 점검할 수 있게 한다.
- 결과는 **점검 결과**(JSON: `changes`, `needs_review`, `llm_dismissed`, `source_alerts`)와 운영자 화면용 **출처 점검 내역**(`checker/source_checks.py` → `source-checks.json`: 변경이 없던 출처 포함, 출처별 버전 변화, 단어 단위 변경 구간, 한국어 번역, 분류 이유, 반영 방식)으로 남는다.
- 실제 보관본 11쌍(바뀐 구간 49곳, 규정 변경 8곳)으로 평가했다. 2026-12-03 NVIDIA Nemotron 실행에서 규정 변경 8건을 모두 찾고 잡음 31건을 모두 걸러 냈으며(당시 사람이 볼 구간 20%), `#213`·`#268` 규칙을 반영한 재채점(`ai/evaluation/results/*.md`)에서도 규정 변경 8/8·잡음 31/31을 유지했다(사람이 볼 구간 약 24.5%).

## 2. Agentic 유지보수 하네스 (`ai/patcher`, `ai/researcher`): 갈래 분류·수정안 생성·격리 검증

현재 저장소의 유지보수 실행은 운영 요청(`purpose: operation`)과 시연 요청(`purpose: demo`) 모두 **실제 BE 대상(`target: backend`) 전용**으로 동작한다(`ai/patcher/backend.py`). 기준 커밋(`base_commit`)의 저장소 사본만 읽고 작업 트리는 건드리지 않는다.

- **표준 로직 유형 기반 `DATA` / `CODE` / `HUMAN` 갈래 분류(`patcher/logic_plan.py`, #462):** 점검 결과의 원문 변경을 기준 커밋의 일본 설계·검수 기록(`data/policies/jp-reference/`, 표준 로직 유형 14개·결정 D1~D29·확정 규칙 38개, [ADR-0017](../adr/0017-jp-design-records.md))과 판정 엔진 capability 목록에 대조해 세 갈래로 나눈다. 인용 검증을 통과하지 못한 근거(`quoteVerification.verified = false`)는 연결과 수정안 어디에도 쓰지 않는다.
  - **`DATA` (데이터 수정):** 엔진 적용 계획이 `existing`·`existing_extend`이거나 기존 규칙 유형의 숫자 상한만 바뀐 경우 → Delta v2 변환 → 승인 판정 → DATA 수정안 생성·검증 경로를 탄다.
  - **`CODE` (코드 수정 필요):** 새 처리기(`new_handler`), 분류 단계(`classify_stage`), 또는 기준 capability에 없는 규칙 유형(`NOT_IN_ENGINE`) → 억지 데이터 패치를 차단하고 `route: CODE` 사람 확인 필요(`ESCALATED`)로 넘긴다.
  - **`HUMAN` (사람 확인):** 해석에 기댄 결정(`decisions.is_interpretation = 1`, D1·D2·D3·D4·D6·D7·D8·D15)에 묶인 규칙(단순 숫자 상한 변경 제외), 범위 밖(`out_of_scope`·`deferred_*`), 검증된 근거 부재 → 연구 에이전트에도 맡기지 않고 무조건 사람 확인으로 넘긴다.
- **DATA 수정안과 시행일 결정([ADR-0012](../adr/0012-effective-date-from-source-update-date.md)):** 공식 출처 점검(`official_sources`), 점검 결과(`check_result`), Delta v2(`deltas_v2`)를 받아 규정 파일(`data/policies/regulations/`)과 성분군 파일(`data/policies/ingredient-groups/`) 단위의 DATA 수정안만 만든다. 시행일이 미확인(`UNVERIFIED`)·불명(`UNKNOWN`)인 delta는 근거 출처 문서의 최신 업데이트 일자로 정하며, 연구 에이전트가 작성한 delta는 상태와 무관하게 근거 출처 일자로 덮어쓴다.
- **연구 에이전트(`ai/researcher/`, #293·#294):** 요청에 `options.research: true`를 켠 경우에만 동작한다. 자동으로 Delta v2로 옮기지 못한 항목(`CODE`·`HUMAN` 갈래 제외)이나 의미 검사 실패 항목을 읽기 전용 도구 9종(규제 지식, 원문 스냅샷, 기준 커밋 규정·성분 해석, 격리 판정 비교, 허용 공식 host 웹 조회)으로 조사해 승인 판정을 통과하는 Delta v2를 내거나 까닭·누락 정보를 붙여 사람 확인 필요로 넘긴다.
- **격리 검증(`RepoRunner`, #289):** 네트워크와 비밀값이 없는 일회용 Docker 컨테이너(`yakgwa-repo-runner`)에서 의존성 대조 → 서식 → Prisma Client 생성 → BE 타입 검사 → 정책 적재 검증(`parsePolicyFiles`, DB 쓰기 없음) → BE 정책 시험(`test:policy` 범위)을 실행한다.
- **대표 입력 판정 비교(`options.assessment_impact`, #323):** 요청에 `options.assessment_impact: true`를 켜면 검증 통과한 수정안을 격리 판정 실행기(`RepoSimulator`)로 실제 BE 판단 엔진(MySQL 없이 실행)에 넣어 기준·수정안 정책의 대표 입력 판정 변화를 Shadow Impact Diff(`impact`)로 보고한다.
- **실제 BE 독립 정답 평가 관문(`patcher/truth.py`, #296):** 사람이 작성한 실제 BE 독립 정답(`be/tests/evaluation/ground_truth/backend/*.json`, AI 읽기·수정 차단)이 있으면 샌드박스를 통과한 수정안(재검증 포함)을 마지막에 읽기 전용 컨테이너로 판정해 비교한다(`EVALUATING` 단계). 수정안이 정답과 다르게 바꾼 판정이 하나라도 있으면(특히 과소판정) `FAILED` 처리하고 승인을 차단한다. 기준 정책부터 이미 달랐던 사례는 기존 불일치(`pre_existing`)로 따로 보고한다.
- **PR 본문 자동 생성(`patcher/pr_body.py`):** 샌드박스와 독립 정답 관문을 모두 통과한 승인 가능 수정안에는 바뀐 규칙, 원문 인용·위치, 검증 결과, 보류된 변경을 정리한 `pr-body.md`를 함께 남긴다.
- **재검증(`revalidation`, #190):** 승인 전에 기준 커밋이 바뀐 수정안은 모델과 연구 에이전트를 부르지 않고 `ai/core/patch_apply.py`로 이전 수정안의 `patch.diff`를 새 기준 커밋 사본에 `git apply`로 적용한 뒤 `RepoRunner`와 독립 정답 관문으로 다시 검증한다. 충돌이 나면 충돌한 파일을 적어 사람 확인 필요(`ESCALATED`)로 끝낸다.

### 실행 결과와 승인 가능(`approvable`)

실행은 다음 중 하나로 끝난다. 실행 오류는 실행 결과가 아니라, 실행이 끝까지 가지 못한 상태다.

| 결과                         | 뜻                                                                          | 남는 것                                                   |
| :--------------------------- | :-------------------------------------------------------------------------- | :-------------------------------------------------------- |
| `VALIDATED` (검증 통과)      | 샌드박스와(있을 경우) 독립 정답 관문을 모두 통과했다                        | 수정안(diff + JSON), 변경 보고서, 출처 점검 내역, PR 본문 |
| `FAILED` (검증 실패)         | 샌드박스 검증 또는 독립 정답 평가에서 틀렸다                                | 수정안, 변경 보고서, 출처 점검 내역                       |
| `ESCALATED` (사람 확인 필요) | `CODE`·`HUMAN` 갈래 등 사람에게 넘긴 변경만 있다                            | 변경 보고서, `logic-plans.json`, 출처 점검 내역           |
| `NO_CHANGE` (변경 없음)      | 정책 의미 변화가 없다                                                       | 변경 보고서, 출처 점검 내역                               |
| `ERROR` (실행 오류)          | 샌드박스 없음, 기준 검증 실패, 15분 제한 초과 등으로 끝까지 실행하지 못했다 | 없음. 환경을 고친 뒤 다시 실행한다                        |

API 실행에서 **승인 가능**(`approvable`)은 **실제 BE 대상(`target: backend`)의 운영 요청(`purpose: operation`)에서 검증 통과(`VALIDATED`)한 수정안**일 때만 참이며, 시연 요청(`purpose: demo`)의 수정안은 항상 거짓이다. 관리자 웹은 `approvable`이 참일 때만 승인 버튼을 연다. 하네스는 커밋, 푸시, 머지, 배포를 하지 않는다.

## 3. 유지보수 실행 API: BE가 실행을 시작하는 방법

`uv run python -m api`로 띄운다(내부망 전용, 포트 `AI_PORT`, 기본 8000). 모든 요청은 `x-internal-token` 헤더에 BE와 같은 `AI_INTERNAL_TOKEN` 값을 담아야 한다.

| 요청                                   | 돌려주는 것                                                                                                                                                                    |
| :------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /runs`                           | 202와 유지보수 실행. 실행은 따로 띄운 프로세스(`api/worker.py`)에서 이어진다. 실제 BE 대상 입력 4종(`official_sources`, `check_result`, `deltas_v2`, `revalidation`)을 받는다. |
| `GET /runs/{run_id}`                   | 실행 상태, 현재 단계, 단계별 이벤트, 실행 결과, `approvable`, `purpose`, `target`, `base_commit`, `base_fingerprint`, `delta_results`                                          |
| `GET /runs/{run_id}/report`            | 변경 보고서(Markdown). 끝난 실행마다 있다                                                                                                                                      |
| `GET /runs/{run_id}/source-checks`     | 출처 점검 내역(`SourceCheckSummary`, `source-checks.json`). 끝난 실행마다 제공되며 BE가 저장해 FE `/maintenance/:runId`에 표시한다                                             |
| `GET /runs/{run_id}/proposal`, `/diff` | 수정안과 그 diff. `VALIDATED`나 `FAILED`일 때만 있다                                                                                                                           |
| `GET /snapshots/{sha256}`              | 보관된 원문 스냅샷(HTML·PDF) 읽기 전용 조회(해시 검증, `X-Content-Type-Options: nosniff`, HTML은 `Content-Security-Policy: sandbox`)                                           |
| `GET /health`                          | 연결 점검                                                                                                                                                                      |

- **BE 내부 알림과 산출물 저장(#187, #387, #388):** `BE_INTERNAL_URL`이 설정되어 있으면 `api/notify.py`의 `RunNotifier`가 실행 접수·단계 전환·종료 시 BE의 `POST /internal/maintenance-runs/notifications`로 `{run_id, status}` 신호를 별도 스레드에서 전송하고 실패 시 백오프로 재시도한다. BE는 신호를 받으면 `GET /runs/{run_id}`와 산출물 경로(`/report`, `/source-checks`, `/proposal`, `/diff`, 미보유 원문 스냅샷 `/snapshots/{sha256}`)를 조회·검증해 DB에 저장한다. 알림이 끊겨도 BE가 실행 ID 조회로 따라잡는다.
- **보관본 재생 모드(#370, #376):** 서버 환경 변수 `YAKGWA_COLLECT_MODE=replay`, `YAKGWA_REPLAY_DIR`, `YAKGWA_SNAPSHOT_DIR`로 운영 흐름 그대로 로컬 보관본을 재생하거나, `YAKGWA_ALLOW_REPLAY=1` 서버에서 시연 요청의 `input.replay_case`(`checker/replay_cases.toml` 5종 사례)를 지정해 단일 실행으로 시연할 수 있다.
- 기본은 한 번에 한 실행만 받고(아니면 `409`), 환경 변수 `AI_MAX_CONCURRENT_RUNS`(1..16)로 늘릴 수 있다(BE는 한 건 제한을 두지 않으므로 상한이 곧 동시 실행 수다). 실행마다 제한 시간은 15분이다. 하네스가 끝나거나 다시 시작하면 남은 실행 프로세스와 검증 컨테이너를 멈춘다. 요청과 응답의 형식은 [`contracts/README.md`](../../contracts/README.md)에 있다.

## 4. 그 밖의 구성 및 과거 데모 코드 생성 실험

- `contracts/`: 유지보수 계약 JSON Schema 7개(`PatchRequest`, `CheckResult`, `MaintenanceRun`, `RegulationDelta`, `ValidationResult`, `ChangeProposal`, `SourceCheckSummary`)와 과거 시나리오 실행 예시(`examples/`), 그리고 BE Zod에서 생성하는 판정 계약(`assessment/`), Delta v2(`regulation/delta.schema.json`), 판정 엔진 capability 목록(`capabilities/rule-types.json`), 출처 레코드·목록(`source/`).
- `ai/` 패키지 구조: 실행 API(`api/`), 변경 점검기·출처 점검 내역(`checker/`), 공용 층(`core/`), 공용 LLM 클라이언트·스케줄러(`llm/`), 실제 BE 패치 하네스·로직 계획·독립 정답 관문(`patcher/`), 연구 에이전트(`researcher/`), Docker 검증 이미지·스크립트(`runner/`), 시스템 프롬프트(`prompts/`), 변경 탐지 정확도 평가(`evaluation/`).
- `ai/tests`: 자동 테스트 **902개**. 기본 `uv run pytest`는 가짜 모델·대역으로 돌고 Docker 시험을 건너뛰며, 실제 컨테이너 검증은 `-m repo_runner`(`YAKGWA_REQUIRE_REPO_RUNNER=1`)로 실행한다.
- **과거 데모 대상 코드 생성 실험(`legacy-demo-before-415` 태그):** 초기 버전에서 시연용 엔진(`ai/demo-target/`)을 대상으로 DATA·CODE 패치 시나리오 7종(S1~S7)을 5회 반복 평가해 **34/35(97.1%) 성공**, 적절한 보류 **14/15**, 과잉 보류·불필요한 코드 수정 **0건**을 기록했다. 1건의 의미 오류(체류 일수 대신 `supplyDays` 치환)는 모델이 직접 작성한 테스트를 통과했지만 **독립 정답 관문이 자동 차단(`FAILED`)**했다. 현재 저장소에서는 실제 BE 대상 통합 완료 후 `ai/demo-target/`을 은퇴시켰으며, 해당 실험은 `legacy-demo-before-415` 태그에서 재현할 수 있다.

## 5. 안전한 이유

- **런타임 할루시네이션 원천 차단:** 여행자 판정은 모델이 아니라 결정론적 판단 엔진(`be/src/policies/`)이 내린다.
- **백엔드 규칙 구성·설계 기록 기반 갈래 제한:** 모델은 변경 분류와 연구 도구 호출만 맡고, `contracts/capabilities/rule-types.json`과 `data/policies/jp-reference/`를 기준으로 `DATA` / `CODE` / `HUMAN` 갈래를 코드가 결정한다. 해석 결정에 묶인 규칙이나 엔진에 없는 조건은 데이터 패치를 원천 차단하고 사람에게 넘긴다.
- **이중 검증 관문 (격리 Docker + 독립 정답):** 실제 BE 대상 수정안은 네트워크·비밀값이 차단된 `RepoRunner`에서 정책 적재·BE 정책 시험·격리 판정 비교(`RepoSimulator`)를 거친 뒤, AI가 읽지도 고치지도 못하는 **독립 정답 평가 테스트**(`be/tests/evaluation/ground_truth/backend/`)로 마지막에 검사한다([ADR-0007](../adr/0007-container-sandbox-and-answer-key-gate.md)).
- **HITL 승인 경계와 비용 통제:** 모든 변경은 사람이 승인하며 AI에는 머지·배포 권한이 없다([ADR-0005](../adr/0005-web-policy-release-and-recovery.md)). 비용과 호출 폭주는 `MAX_COST_USD`(기본 1.00달러)와 API별 하루 요청 한도로 막는다.

## 6. 진행 상황 (2026-12-10 기준)

- **완료:**
  - 변경 점검기(`ai/checker`), 실제 BE 패치 하네스(`ai/patcher`), 유지보수 실행 API(`ai/api`) 구축 및 패키지 계층 분리(`ai/core/`, `ai/llm/`, `ai/prompts/`).
  - BE Zod 기반 공유 계약 생성 8종(판정 계약, Delta v2, capability 목록 #268, 출처 레코드·목록 ADR-0011)과 `RULE_TERMS_CHANGED`(#213)·확인용 표본 추출(#369).
  - 실제 BE 대상 단일화(`target: backend`, #290·#415), 공식 출처 점검 입력(#291), 기준 커밋 사본 검증(#189), 재검증(#190), ADR-0012 시행일 결정(#325), 연구 에이전트(`ai/researcher/`, #293·#294), 격리 판정 비교(`options.assessment_impact`, #323).
  - 일본 설계·검수 기록 기반 표준 로직 유형 갈래 분류(`logic_plan.py`, #462, ADR-0017), 승인 가능 수정안 PR 본문 생성(`pr_body.py`), **실제 BE 대상 독립 정답 관문(`truth.py`, #296)**.
  - 출처 점검 내역 생성·API(`GET /runs/{run_id}/source-checks`, `checker/source_checks.py`), BE–AI 내부 알림·산출물 저장(#187·#387·#388), FE 시연 화면(`/maintenance`, `SourceChecks`), 보관본 재생 모드(#370·#376) 및 E2E 검증(#389).
- **남은 과제:**
  - 관리자 인증 기반 승인·반려·자동 PR/배포 HTTP 경로(`be/src/review/`, ADR-0005) 완성.
  - 운영용 유료 LLM 경로 확정 및 일본 외 타 국가(미국·싱가포르·EU 등) 공식 출처·규칙 확장.
  - 보관본 재생 및 변경 점검 반복 실행(k=3) 정량 평가 확장.

## 더 읽을 것

- 용어: [`GLOSSARY.md`](../../GLOSSARY.md)의 "유지보수 실행과 수정안", "검증과 판정 비교"
- 변경 점검기: [`ai/README.md`](../../ai/README.md)
- 유지보수 하네스와 평가 결과: [`ai/patcher/README.md`](../../ai/patcher/README.md)
- 공유 계약과 실행 API: [`contracts/README.md`](../../contracts/README.md)
- 전체 시스템 동작 다이어그램: [`system-flows-and-architecture.md`](../architecture/system-flows-and-architecture.md)
- 명세: [#26](https://github.com/WooDDANG/yakgwa/issues/26)(유지보수 실행의 AI 흐름과 BE 연동)
