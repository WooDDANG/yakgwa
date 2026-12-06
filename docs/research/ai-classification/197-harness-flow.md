# #197 조사: AI 유지보수 하네스(`ai/`)와 BE(`be/`)의 유지보수 입출력

- 기준: `origin/main` (2026-12-06 `git fetch` 후 `git show origin/main:<경로>`로 읽음). 아래 `파일:줄`은 모두 origin/main 기준이다.
- 결정은 하지 않고 사실만 적었다. 확인하지 못한 것은 "미확인"으로 표시했다.

## 답

### 흐름 (구현된 것 = 실선, ADR에만 있는 것 = `[미구현]`)

```text
공식 출처(HTML/PDF)
   │  ai/checker  (python -m checker run|replay)
   ▼
CheckResult JSON  reports/changes/<시각>.json   (contracts/check-result.schema.json)
   │  POST /runs {input:{kind:"check_result"|"deltas"|"scenario"}}   ← 호출자: 테스트용 FE·curl
   │  ([미구현] BE가 MaintenanceRun을 만들고 AI를 호출 / official_sources 입력은 501)
   ▼
ai/patcher  worker → Harness.propose
   1. delta.py  CheckResult/시나리오 → RegulationDelta 목록
   2. route.py  DATA | CODE | ESCALATE | NONE
   3. BASELINE  수정 전 엔진 스냅샷을 Docker에서 검증
   4. DATA      data_patch.py: data/policies/<나라>.json의 rules[] 행 추가·수정 (LLM 없음)
   5. CODE      codegen.py: LLM이 새 조건 처리기+시험 2파일 작성 → checks.py 정적검사 → Docker (최대 3회)
   6. SANDBOX   validate.sh: prettier → tsc → impact.mjs(대표 입력 판정) → vitest
   6b. GROUND_TRUTH  truth.py: be/tests/evaluation/ground_truth/<시나리오>.json → 읽기 전용 컨테이너에서 impact.mjs만
   ▼
reports/patches/<run_id>/ {proposal.json(ChangeProposal), patch.diff, files/, logs/, report.md}
reports/runs/<run_id>/run.json (MaintenanceRun)
   │  GET /runs/{id}, /proposal, /diff, /report   (x-internal-token)
   ▼
[미구현] AI → BE 콜백(BE_INTERNAL_URL) / BE가 ChangeProposalVersion·ValidationAttempt 저장하는 경로·API
BE 저장소 함수만 있음: policy-operations.ts(startMaintenance·approve·reject·배포 기록) — 라우트·서비스에서 호출하지 않음
   ▼
[미구현] 관리자 웹 승인 → PR → CI → 머지 → db:load:policies → PolicyRelease 전환(ADR-0005)
```

### 1. 각 단계의 입력과 출력

- **점검기(`ai/checker`)**: 입력은 `checker/sources.toml`의 공식 출처와 규칙 JSON(`--rules`, 없으면 `data/policies/` 아래 `*.json`을 rglob, `rules` 키만 읽음)이다. 출력은 `CheckResult` JSON(`changes`·`needs_review`·`llm_dismissed`·`source_alerts` 등)이고 `reports/changes/<시각>.json`과 `data/snapshots/`에 쓴다. 규칙과 코드는 고치지 않는다.
- **패치 에이전트(`ai/patcher`)**: 입력은 `PatchRequest`(`input.kind` = `scenario` | `check_result` | `deltas`, `official_sources`는 501)이고, 내부에서 `RegulationDelta[]`로 바꾼다. 출력은 `AgentState`이며 `ChangeProposal` 계약으로 `proposal.json`·`patch.diff`·`files/`·`logs/`·`report.md`에 쓴다. 실행 상태 `MaintenanceRun`은 `run.json`에 쓴다. API는 FastAPI의 `POST /runs`(202), `GET /runs/{id}`, `/proposal`, `/diff`, `/report`, `/health`, `/scenarios`이다.
- **격리 검증 샌드박스(`ai/patcher/runner.py`와 `ai/runner/`)**: 입력은 경로→바이트 사전(`files`, 허용 경로 스냅샷에 수정안을 반영한 것), 서식을 맞출 경로 목록, 대표 입력(`.harness/impact-cases.json`)이다. 출력은 `ValidationResult`(서식·tsc·vitest 결과, `impact`=입력별 `verdict`와 걸린 규칙)와 서식을 맞춘 파일이다. 독립 정답은 `evaluate()`가 따로 받아 판정 목록만 표준 출력으로 낸다.
- **BE 인계**: 구현된 것은 `GET /health` 연결 점검(`be/src/clients/maintenance-harness.ts`)과 Prisma 모델(`MaintenanceRun`·`ChangeProposalVersion`·`ValidationAttempt`·`ReviewDecision`·`DeploymentAttempt`)과 저장소 함수(`be/src/repositories/policy-operations.ts`)뿐이다. 저장소 함수는 `be/tests/full-schema-mysql.test.ts`에서만 쓴다. BE가 AI에 실행을 요청하는 코드, AI가 BE로 결과를 보내는 콜백, 승인·반려 API, `be/src/review/`는 origin/main에 없다(미구현).

### 2. 수정안이 `data/policies/medications/`를 만들거나 고칠 수 있는가

- **지금 코드로는 없다.** 패치 에이전트의 데이터 패치는 `data/policies/<나라 소문자>.json` 한 파일의 `rules[]` 행만 고친다(`target.py:127-128`, `harness.py:213-218`, `harness.py:328-337`, `data_patch.py:55-100`). 이 형식은 시연용 엔진(`ai/demo-target/data/policies/jp.json`)의 것이고, 실제 `data/policies/`(medications/·regulations/·sources/)와 다르다. 하네스 대상은 `worker.py:87`의 `Target(DEMO_TARGET)`으로 고정돼 있다(CLI는 `--target`, 기본값 DEMO_TARGET). 저장소 루트를 대상으로 주면 `be/src/policies/conditions.json`이 없어 `Target.__init__`이 거부한다(`target.py:80-81`).
- **허용 경로의 강제(구현됨)**:
  - 샌드박스로 복사하는 것은 `SNAPSHOT = ("package.json", "tsconfig.json", "be/src/policies", "be/tests/policies", "data/policies")`뿐이다(`target.py:31`, `target.py:130-141`). 이 경로는 대상 루트 기준이라 지금은 `ai/demo-target/` 아래다.
  - 모델(LLM)이 쓰는 파일은 `be/src/policies/conditions/<module>.ts`와 `be/tests/policies/conditions/<module>.test.ts` 두 개뿐이다. 경로는 하네스가 정하고(`checks.py:38-43`, `harness.py:465-492`), import 허용 목록과 금지 문법은 `checks.py:17-35`, `checks.py:46-79`에 있다.
  - `conditions.json`·`registry.ts`·규칙 행은 하네스 코드가 쓴다(`harness.py:470-489`). `types.ts`와 기존 시험은 바꿀 수 없다(patcher README 안전장치. 코드상으로는 모델 답에 그 파일 키가 없다는 것으로 막힌다).
  - 모델은 파일 시스템이나 도구에 접근하지 못한다. 하네스가 프롬프트에 고정 파일 5개만 넣는다(`codegen.py:95-102`).
  - 하네스는 대상 파일을 직접 쓰거나 커밋하지 않고 `reports/patches/`에만 출력한다(`proposal.py:26`, `proposal.py:58-75`).
- **저장소 보호(리뷰 가시화만)**: `.github/CODEOWNERS:5-12`(`/data/policies/`, `/be/tests/evaluation/`, `/be/src/review/`, `/ai/runner/`, `/ai/patcher/runner.py`, `/ai/patcher/target.py`)와 `.github/workflows/ci.yml:102-`의 `pr-boundary-comment`가 있다. 이 장치는 PR 코멘트일 뿐이고 차단은 하지 않는다.
- **차단 경로 목록을 코드로 명시한 것은 없다.** 허용 경로 화이트리스트(복사 대상과 쓰기 대상 고정)로 차단을 대신한다.

### 3. 독립 정답 평가 테스트(`be/tests/evaluation/`)

- **구조**: `README.md`와 `ground_truth/S1.json`(2건), `S2.json`(4건), `S3.json`(6건), `S3b.json`(3건)이 있다. 다른 Baseline 평가 코드는 이 폴더에 없다.
- **형식**: `{scenario, written, note_ko, cases:[{id, label_ko, input, expect}]}`. `input`은 시연용 엔진의 `PolicyInput`(`country`, `direction`, `travelDate`, `ingredientInn`, `supplyDays`, `totalAmount`, `documents` …, `ai/demo-target/be/src/policies/types.ts:18-27`)이다. 실제 BE의 품목(품목기준코드)·목적지 입력이 아니다. `expect`는 `PROHIBITED|UNKNOWN|APPROVAL_REQUIRED|NO_RESTRICTION_FOUND` 중 하나다(`ai/checker/rules.py:32`, 검사는 `truth.py:25-36`).
- **AI 접근 차단(구현됨)**:
  1. 하네스 호스트 프로세스만 읽는다(`truth.py:21`, `truth.py:39-41`).
  2. 샌드박스 스냅샷에 들어가지 않는다(`target.py:31`).
  3. 프롬프트와 재시도 피드백에 넣지 않는다. 시험 `ai/tests/test_patcher.py:439-447`이 프롬프트에 정답 id·label이 없는지 확인한다.
  4. 평가는 `be/tests/`를 뺀 엔진만(`truth.py:49-51`) 읽기 전용 마운트로 `impact.mjs`만 돌리고 결과는 stdout으로만 받는다(`runner.py:155-200`).
  5. 하나라도 틀리면 `FAILED`이고 `approvable=false`다(`harness.py:255-268`).
- **적용 범위**: 시나리오 입력에만 자동으로 붙는다(`worker.py:53-59`의 `truth_for`). `check_result`·`deltas` 입력은 truth가 `None`이다(`worker.py:60-70`). 실제 수정안은 검토자가 기대 판정 파일을 적어 `python -m patcher check <run_id> --ground-truth`로 검사한다(`proposal.py:240-`).

### 4. "품목 검토 초안"이 붙을 수 있는 접점 (사실만)

- **최종 저장 형식**: `data/policies/medications/<9자리>.json`. 스키마는 `be/src/loaders/policy-release/policy-files.ts:22-43`의 `z.strictObject`이고 필드는 `catalogSha256, productName, manufacturer, dosageForm, category, imageUrl, medicationClass, maxDaily{quantity,unit}, ingredients[{whoInn, amount, amountUnit, basisQuantity, basisUnit, percentage}]`이다. strict라 근거(evidence)나 목적지 분류 필드를 더하면 적재가 실패한다. DB의 `MedicationVersion`·`MedicationIngredient`(`be/prisma/schema.prisma:58-104`)에도 근거·목적지 분류 칼럼이 없다. 근거(`evidence`)는 규정 파일에만 있다(`policy-files.ts:80-81`, `RegulationEvidence`).
- **목적지 분류**: `GLOSSARY.md:46-47`은 "검토 품목 데이터에 기록"한다고 정의한다. 그러나 품목 파일 스키마와 DB에 해당 필드가 없다(미구현).
- **초안의 원자료가 될 수 있는 것**: `CatalogEntry.approvedDosage`, `ingredientText`(`schema.prisma:37-56`). 적재는 `data-pipeline/korea_catalog.py`가 한다.
- **하네스 쪽 접점 후보**(현재 품목을 다루는 코드는 없다):
  - (a) 입력 `RegulationDelta`(`contracts/regulation-delta.schema.json`): 필드가 규정 행 중심(`ingredient_inn`, `condition_type`, `value` …)이고 품목코드·함량·1일 최대 복용량 필드가 없다.
  - (b) 처리 경로 `route.py`의 DATA·CODE·ESCALATE·NONE: 품목용 경로는 없다.
  - (c) 데이터 패치 `data_patch.py`·`Target.policy_path`: 나라별 rules 파일만 다룬다.
  - (d) 출력 `ChangeProposal`(`contracts/change-proposal.schema.json`, `additionalProperties:false`): `files`는 경로→SHA-256이라 임의 경로 파일을 담을 수 있다. 다만 생성 경로가 없다. 근거·검토 메모를 담을 별도 필드는 없고 `notes`·`actions`(문자열 배열)만 있다.
  - (e) BE `ChangeProposalVersion`(`patchLocation`/`patchSha256`/`reportLocation`, `schema.prisma:393-411`): diff와 보고서 위치만 저장한다.
  - (f) 검증: `impact.mjs`는 `data/policies/<나라>.json`과 `engine.ts`의 `decide`만 부른다(`ai/runner/impact.mjs:6-19`). 실제 BE 엔진(`be/src/policies/assessment.ts`)이나 품목 파일로 판정하는 경로는 없다.
- **ADR상 위치**: ADR-0001(`0001:13`)은 "데이터(JSON) 또는 정책 코드(TS) 수정안"을 하네스 역할로 둔다. ADR-0003(`0003:12`)은 허용 경로에 `data/policies/`를 넣는다(medications 포함 여부는 따로 말하지 않는다). ADR-0005·0007은 품목 데이터를 언급하지 않는다.

## 근거 표

| #   | 사실                                                                                                           | 근거                                                                                                    | 상태                                                                                  |
| :-- | :------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------ |
| 1   | 사용자 요청 경로는 LLM 없이 결정론 엔진, 유지보수는 `ai/`, 최종 승인 게이트는 `be/src/review/`                 | `docs/adr/0001…md:12-14`                                                                                | 엔진·`ai/` 구현, `be/src/review/` 없음                                                |
| 2   | 허용 패치 경로 `be/src/policies/`, `be/tests/policies/`, `data/policies/`. `be/tests/evaluation/` 접근 차단    | `docs/adr/0003…md:12-13`                                                                                | 구현(단 대상은 demo-target)                                                           |
| 3   | Git Worktree 샌드박스(`be/src/sandbox/`)는 ADR-0007로 대체, Docker 일회용 컨테이너 사용                        | `docs/adr/0007…md:5,13,24`                                                                              | 구현(`runner.py:202-236`)                                                             |
| 4   | 독립 정답 관문: 검증 통과 뒤 별도 읽기 전용 컨테이너에서 평가하고, 틀리면 승인 불가                            | `0007:14`, `truth.py:54-93`, `runner.py:155-200`, `harness.py:255-268`                                  | 구현                                                                                  |
| 5   | BE가 작업 ID를 영속화하고 AI에 실행 요청, AI가 결과를 같은 ID로 BE에 전달                                      | `docs/adr/0005…md:13`                                                                                   | 미구현(콜백 없음: `contracts/README.md:39,106`)                                       |
| 6   | 승인 시 기준 커밋과 변경안 해시 기록 → PR → CI → 머지 → 릴리스 전환과 복구                                     | `0005:18-29`                                                                                            | DB 모델과 저장소 함수만(`policy-operations.ts:70-400`), 호출 경로 없음                |
| 7   | 샌드박스 복사 대상 화이트리스트                                                                                | `ai/patcher/target.py:31,130-141`                                                                       | 구현                                                                                  |
| 8   | 하네스 대상은 데모 엔진 고정                                                                                   | `ai/patcher/worker.py:87`, `ai/patcher/__main__.py:346,387`                                             | 구현                                                                                  |
| 9   | 대상 판별 조건 `be/src/policies/conditions.json` 필요                                                          | `target.py:27,80-81`                                                                                    | 실제 `be/src/policies/`에는 없음(assessment.ts 등 3파일)                              |
| 10  | 데이터 패치 대상은 `data/policies/<나라>.json`의 `rules[]`                                                     | `target.py:127-128`, `harness.py:213-218,328-337`, `data_patch.py:55-100`                               | 구현(데모 형식)                                                                       |
| 11  | 모델이 쓰는 파일 2개와 정적 검사                                                                               | `checks.py:17-79`, `harness.py:465-492`                                                                 | 구현                                                                                  |
| 12  | 모델 프롬프트에 넣는 파일 5개                                                                                  | `codegen.py:95-102`                                                                                     | 구현                                                                                  |
| 13  | 검증 순서: prettier → tsc → impact → vitest                                                                    | `ai/runner/validate.sh:10-23`                                                                           | 구현                                                                                  |
| 14  | 대표 입력 판정은 `engine.ts`의 `decide` + `data/policies/<나라>.json`                                          | `ai/runner/impact.mjs:6-19`                                                                             | 구현(데모)                                                                            |
| 15  | 컨테이너 제한(네트워크 없음, 읽기 전용, cap-drop, 메모리·CPU·pids)                                             | `runner.py:202-236`                                                                                     | 구현                                                                                  |
| 16  | PatchRequest 입력 4종, official_sources는 501                                                                  | `contracts/patch-request.schema.json`, `worker.py:30,48-71`, `api.py:130-156`                           | 3종 구현                                                                              |
| 17  | API 라우트와 내부 토큰                                                                                         | `api.py:93-97,118-199`, `contracts/README.md:26-41`                                                     | 구현                                                                                  |
| 18  | 출력 파일 `reports/patches/<run_id>/…`, `files`는 경로→SHA-256                                                 | `proposal.py:26,58-75`, `contracts/change-proposal.schema.json`(`additionalProperties:false`)           | 구현                                                                                  |
| 19  | `AgentState` 필드(base_commit, base_release, proposal_hash, validation_attempts, approvable)                   | `harness.py:45-78`                                                                                      | 구현. `base_release`와 `snapshots`는 항상 null·빈 배열(`contracts/README.md:106-108`) |
| 20  | 정답 파일 위치와 형식 검사                                                                                     | `truth.py:21-41`, `be/tests/evaluation/ground_truth/*.json`                                             | 구현                                                                                  |
| 21  | 정답이 프롬프트에 없음을 시험                                                                                  | `ai/tests/test_patcher.py:439-447`                                                                      | 구현                                                                                  |
| 22  | 정답 자동 적용은 시나리오만                                                                                    | `worker.py:53-70`                                                                                       | 구현                                                                                  |
| 23  | BE→AI 호출은 `/health` 연결 점검뿐                                                                             | `be/src/clients/maintenance-harness.ts:1-17`, `be/src/loaders/compose-app.ts:46-58`                     | 구현                                                                                  |
| 24  | BE 유지보수 DB 모델                                                                                            | `be/prisma/schema.prisma:337-500`(MaintenanceRun 363, ChangeProposalVersion 393, ValidationAttempt 413) | 구현(마이그레이션 `20261206100001_maintenance_run`, `…100002_policy_operations`)      |
| 25  | 승인 조건: approvable, run DONE·VALIDATED, 최신 SANDBOX·GROUND_TRUTH 통과, 환경의 활성 릴리스 커밋 = 기준 커밋 | `policy-operations.ts:123-187`                                                                          | 저장소 함수만. 호출하는 곳은 `be/tests/full-schema-mysql.test.ts:6,192,195`뿐         |
| 26  | BE API 라우트에 유지보수·승인 라우트 없음                                                                      | `be/src/api/routes/`(assessment-history, assessments, countries, health, medications)                   | 미구현                                                                                |
| 27  | 품목 파일 스키마(strict, 근거·목적지 분류 필드 없음)                                                           | `be/src/loaders/policy-release/policy-files.ts:22-43,109`                                               | 구현                                                                                  |
| 28  | 목적지 분류와 검토 품목 데이터 정의                                                                            | `GLOSSARY.md:46-47`                                                                                     | 용어만, 필드 없음                                                                     |
| 29  | 규정의 근거 `evidence[{sourceId, locator}]`                                                                    | `policy-files.ts:80-81`, `data/policies/README.md:99`                                                   | 구현(규정만)                                                                          |
| 30  | 품목 DB 모델에 근거 칼럼 없음                                                                                  | `schema.prisma:58-104`                                                                                  | —                                                                                     |
| 31  | 카탈로그 원자료(`approvedDosage`, `ingredientText`)                                                            | `schema.prisma:37-56`                                                                                   | 구현                                                                                  |
| 32  | `ai/` 코드에 `medications/` 참조 없음                                                                          | `git grep "medications/" origin/main -- ai/` 결과 0건(README 제외)                                      | —                                                                                     |
| 33  | 점검기는 `data/policies/`를 rglob해 `rules` 키만 합침                                                          | `ai/checker/rules.py:78-97`, `ai/checker/__main__.py:37,56-59`                                          | 구현. 실제 정책 파일에는 `rules` 키가 없음                                            |
| 34  | 보호 경로 리뷰 가시화(차단은 아님)                                                                             | `.github/CODEOWNERS:5-12`, `.github/workflows/ci.yml:102-`                                              | 구현                                                                                  |

## 미확인

- 점검기를 실제 `data/policies/`(medications·regulations 형식)로 돌렸을 때의 동작. 코드상으로는 `rules` 키가 없어 빈 규칙 집합이 될 것으로 보이나 실행해 보지 않았다.
- 하네스를 저장소 루트로 돌렸을 때 `_policies()`가 `release.json` 등을 어떻게 다루는지. `Target` 생성 단계에서 거부되므로 그 뒤는 실행 경로가 없다.
- `be/tests/evaluation/`을 Baseline A·B 비교 평가에 실제로 쓰는 코드. origin/main에서 찾지 못했다(`ai/evaluation/`은 점검기 탐지 정확도 평가로, 이 폴더를 읽지 않는 것으로 보이나 전수 확인은 하지 않음).
- ADR-0003의 "에이전트 읽기 접근 차단"이 파일 권한·CI 등으로 강제되는지. 코드상으로는 모델에게 도구나 파일 접근이 없다는 구조로만 막히고, 별도의 권한 강제는 찾지 못했다.
- 이슈 #197 본문과 댓글은 읽지 않았다(질문은 위임 내용 기준).
- `be/src/policies/assessment.ts`(실제 엔진)와 데모 엔진 `PolicyInput`의 대응 관계, 품목 단위 판정 입력의 세부 형식은 깊이 읽지 않았다.
