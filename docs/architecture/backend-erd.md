# 약과 전체 백엔드 ERD

약과의 의약품 카탈로그, 판정 정책, 조회 이력·세션, 판정 실행 디버깅, AI 유지보수 산출물을 연결하는 단일 MySQL 논리 모델(**17개 테이블**)이다. 식약처 수집 원본은 `CatalogEntry`에 두고, 판정에 쓰는 품목·규정 버전은 Git `data/policies/`의 검토된 JSON에서 적재해 `PolicyRelease`에 고정한다. 불변 스냅샷 하위 목록(품목 성분, 규정 대상 성분·근거, 릴리스 커버리지, 유지보수 이벤트·스냅샷·검증 시도, 디버깅 이벤트)은 부모 테이블의 JSON 컬럼으로 통합하고, 별도 디버깅 DB였던 `DebugTrace`도 단일 앱 DB로 통합했다.

- 참고: [인터랙티브 ERD (`backend-erd.erd.json`, VS Code ERD Editor)](./backend-erd.erd.json) · [BE 구조 #9](https://github.com/WooDDANG/yakgwa/issues/9) · [유지보수 #8](https://github.com/WooDDANG/yakgwa/issues/8) · [ADR-0005](../adr/0005-web-policy-release-and-recovery.md) · [ADR-0006](../adr/0006-git-policy-source-and-release-loading.md)

---

## 1. 카탈로그, 규정, 원문 근거와 정책 릴리스 (11개 테이블)

```mermaid
erDiagram
    %% 의약품 카탈로그
    CATALOG_IMPORT ||--o{ CATALOG_ENTRY : imports
    MEDICATION ||--o{ CATALOG_ENTRY : collected_as
    MEDICATION ||--o{ MEDICATION_VERSION : versions
    CATALOG_ENTRY ||--o{ MEDICATION_VERSION : reviewed_from

    %% 공식 원문 문서
    SOURCE_DOCUMENT ||--o{ SOURCE_SNAPSHOT : captures

    %% 정책 릴리스 및 환경 활성화
    POLICY_RELEASE ||--o{ RELEASE_MEDICATION : pins
    MEDICATION_VERSION ||--o{ RELEASE_MEDICATION : selected
    POLICY_RELEASE ||--o{ RELEASE_REGULATION : pins
    REGULATION_VERSION ||--o{ RELEASE_REGULATION : selected
    POLICY_RELEASE o|--o{ SERVICE_ENVIRONMENT : active_for

    CATALOG_IMPORT {
        char_36 id PK
        text source_location
        char_64 source_sha256 UK
        datetime imported_at
        varchar_191 provider
    }
    MEDICATION {
        char_36 id PK
        varchar_32 item_code UK
    }
    CATALOG_ENTRY {
        char_36 id PK
        char_36 catalog_import_id FK
        char_36 medication_id FK
        varchar_32 item_code
        text product_name
        varchar_191 manufacturer "NULL"
        varchar_191 permit_status "NULL"
        varchar_191 prescription_class_raw "NULL"
        varchar_191 dosage_form "NULL"
        text approved_dosage "NULL"
        text ingredient_text "NULL"
    }
    MEDICATION_VERSION {
        char_36 id PK
        char_36 medication_id FK
        char_36 catalog_entry_id FK
        char_64 content_sha256
        varchar_191 product_name
        varchar_191 manufacturer "NULL"
        varchar_191 dosage_form "NULL"
        varchar_191 category "NULL"
        text image_url "NULL"
        enum medication_class "PRESCRIPTION|OTC"
        decimal max_daily_quantity "DECIMAL(20,8) NULL"
        varchar_191 max_daily_unit "NULL"
        json destination_classes "NULL"
        json ingredients_json "WHO INN 성분·함량 배열"
    }
    REGULATION_VERSION {
        char_36 id PK
        varchar_191 regulation_id
        char_64 content_sha256
        char_2 country_code
        enum direction "IMPORT|EXPORT"
        date effective_from
        date effective_to "NULL"
        enum target_type "ALL|MEDICATION_CLASS|INGREDIENTS|DESTINATION_CLASS"
        enum target_medication_class "PRESCRIPTION|OTC NULL"
        enum target_destination_class "PRESCRIPTION_CATEGORY|OTHER|UNREVIEWED NULL"
        varchar_191 ingredient_group_name "NULL"
        json target_ingredients_json "WHO INN string[]"
        varchar_191 rule_type
        json parameters
        json next_actions "NULL"
        json evidence_json "인용 근거 배열"
    }
    SOURCE_DOCUMENT {
        varchar_191 id PK
        varchar_191 authority
        text url
    }
    SOURCE_SNAPSHOT {
        char_36 id PK
        varchar_191 source_document_id FK
        datetime captured_at
        text source_location
        char_64 source_sha256
    }
    POLICY_RELEASE {
        char_36 id PK
        varchar_64 policy_commit_sha UK
        date reviewed_on
        enum creation_path "INITIAL_SEED|CHANGE_PROPOSAL"
        char_36 origin_change_proposal_version_id UK,FK "NULL"
        json coverage_json "국가→영역별 커버리지 상태"
        datetime created_at "적재 시각, 최근 정책 버전 선택 기준"
    }
    RELEASE_MEDICATION {
        char_36 policy_release_id PK,FK
        char_36 medication_id PK,FK
        char_36 medication_version_id FK
    }
    RELEASE_REGULATION {
        char_36 policy_release_id PK,FK
        char_36 regulation_version_id PK,FK
    }
    SERVICE_ENVIRONMENT {
        varchar_191 id PK
        char_36 active_release_id FK "NULL"
        int activation_generation "UNSIGNED DEFAULT 0"
    }
```

| 개체                                                        | 식별자와 주요 데이터                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CatalogImport` · `CatalogEntry`                            | 수집 ID, 원본 위치·해시, 수집일, 제공 기관. 수집 행마다 품목기준코드, 원본 상품명·업체명·허가 상태(`permit_status`)·원본 전문/일반 구분(`prescription_class_raw`)·제형, 허가 용법·용량과 성분명 원문                                                                                             |
| `Medication` · `MedicationVersion`                          | 품목기준코드(`item_code`)와 API UUID(`medicationId`) 앵커. 검토 품목 버전은 내용 해시, 대조한 `CatalogEntry`, 상품명·업체명·제형·효능 분류·이미지 URL, 전문/일반 구분, 1일 최대 복용량, 나라별 목적지 분류(`destination_classes`), 불변 WHO INN 성분·함량 목록(`ingredients_json`)을 보관한다    |
| `RegulationVersion`                                         | 규정 버전 ID, 논리 규정 ID(`regulation_id`), 내용 해시, 국가·반입/반출 방향, 시행 시작/종료일, 적용 대상 유형, 대상 전문/일반 구분·목적지 분류, 성분군 표시명, 대상 WHO INN 성분 배열(`target_ingredients_json`), 규칙 종류·파라미터, 다음 행동(`next_actions`), 인용 근거 목록(`evidence_json`) |
| `SourceDocument` · `SourceSnapshot`                         | 공식 문서 ID·기관·URL, 수집 시각·원문 위치·SHA-256 해시. `RegulationVersion.evidence_json`의 `{ sourceId, sourceSnapshotId, locator }`와 유지보수 `snapshots_json`이 이를 참조한다                                                                                                               |
| `PolicyRelease` · `ReleaseMedication` · `ReleaseRegulation` | 릴리스 ID, 머지 커밋 SHA(고유), 검토 기준일, 생성 경로(`INITIAL_SEED`·`CHANGE_PROPOSAL`), 원본 수정안 버전(고유, 선택), 나라·규제 영역별 커버리지 상태 JSON(`coverage_json`), 선택된 품목·규정 버전 연결                                                                                         |
| `ServiceEnvironment`                                        | 환경 ID, 활성 릴리스 ID, 전환 세대 번호. 최초 활성화 전에는 활성 ID가 비어 있고 세대 번호는 0이다                                                                                                                                                                                                |

### 무결성 및 릴리스 제약

- **검토 품목과 원본의 일치:** `MedicationVersion(medication_id, catalog_entry_id)`가 `CatalogEntry(medication_id, id)`의 고유 키를 참조하는 복합 외래 키를 둔다.
- **품목당 단일 버전 고정:** `ReleaseMedication`은 `(policy_release_id, medication_id)`를 기본 키로 두어 한 릴리스에서 품목당 한 버전만 선택한다. `(medication_id, medication_version_id)`는 `MedicationVersion(medication_id, id)`를 참조하는 복합 외래 키로 다른 품목의 버전 연결을 원천 차단한다.
- **릴리스 생성 경로 제약:** `policy_release_origin_matches_creation_path` CHECK 제약으로 `INITIAL_SEED`일 때 `origin_change_proposal_version_id IS NULL`, `CHANGE_PROPOSAL`일 때 `IS NOT NULL`을 DB 수준에서 강제한다.
- **시간대별 규정 개정본:** 같은 논리 규정 ID의 시간대별 개정본은 한 릴리스에 함께 넣을 수 있으며, 적용 기간이 겹치는 버전은 발행 검증에서 걸러낸다.
- **불변성과 판정 기준:** 발행한 `PolicyRelease`와 연결된 `MedicationVersion`·`RegulationVersion` 및 내장 JSON 스냅샷은 불변으로 다룬다. 판정은 실행본이 고정한 릴리스 데이터만 읽는다.
- **함량 합산 및 `UNKNOWN` 처리:**
  - 적용한 성분과 함량·단위는 `MedicationVersion.ingredients_json`에서 읽고, 기준 수량은 양수로 검증한다.
  - 동일 WHO INN 성분 중 정책이 요구하는 형태·단위로 검증된 환산이 가능한 양을 합산한다. 자료가 모자라면 확정 총량과 확인된 소계를 구분하고, 근거가 확인되지 않은 기준은 이유와 함께 `UNKNOWN`으로 처리한다. 정책 저장소 조회 장애는 HTTP `503`으로 처리한다.

### Git 원본에서 적재

규정, 원문 근거, 검토 품목 데이터의 정본은 Git `data/policies/`의 `regulations/`, `medications/`, `sources/`다. [ADR-0005](../adr/0005-web-policy-release-and-recovery.md)의 반영 작업이 머지 커밋의 JSON을 한 트랜잭션으로 적재하고, 그 커밋에 대응하는 `PolicyRelease` 하나를 만든다. 롤백은 이전 릴리스를 다시 활성화한다. ([ADR-0006](../adr/0006-git-policy-source-and-release-loading.md))

- **버전 행 대응(멱등 적재):** 규정과 검토 품목 항목은 안정 ID를 가진다. 정규화한 내용의 해시가 직전 버전과 같으면 기존 `RegulationVersion` 또는 `MedicationVersion` 행을 릴리스에 재사용한다.
- **식약처 원본과 검토 버전 분리:** `CatalogEntry`는 검색 후보와 검토 자료로만 쓴다. 검토 품목 데이터에 없는 품목은 정책 근거 부족으로 `UNKNOWN`과 이유를 반환한다.
- **규정 적용 대상 및 성분군 전개:** `RegulationVersion.target_type`은 `ALL`, `MEDICATION_CLASS`, `INGREDIENTS`, `DESTINATION_CLASS` 중 하나다. `INGREDIENTS`일 때 Git JSON의 성분군을 WHO INN 문자열 배열로 펼쳐 `target_ingredients_json`에 저장하고, 표시용 이름을 `ingredient_group_name`에 남긴다.

---

## 2. 조회 이력, 세션과 판정 디버깅 (4개 테이블)

```mermaid
erDiagram
    POLICY_RELEASE ||--o{ ASSESSMENT_HISTORY : evaluates
    POLICY_RELEASE ||--o{ JUDGEMENT_SESSION : pins

    ASSESSMENT_HISTORY {
        char_36 id PK
        varchar_128 session_id
        char_36 policy_release_id FK
        varchar_64 trace_id UK
        char_2 origin
        char_2 destination
        json input
        json result
        json evidence
        datetime assessed_at
        datetime deleted_at "NULL"
    }
    ASSESSMENT_SESSION {
        varchar_128 session_id PK
        int expires "UNSIGNED"
        mediumtext data "NULL"
    }
    JUDGEMENT_SESSION {
        char_36 id PK
        char_36 policy_release_id FK
        json issued_question_ids
        json last_input
        datetime created_at
        datetime expires_at
    }
    DEBUG_TRACE {
        varchar_64 trace_id PK
        char_36 policy_release_id
        datetime started_at
        int duration_ms "UNSIGNED"
        varchar_191 outcome
        json events_json "단계 이벤트 배열"
    }
```

| 개체                | 식별자와 주요 데이터                                                                                                                                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AssessmentHistory` | 이력 ID, 익명 브라우저 세션 ID(`session_id`), 릴리스 ID, 요청 추적 ID(`trace_id`, 고유), 출발·목적지 국가, 표준 입력·결과·근거 JSON 스냅샷, 실행·소프트 삭제 시각                                                                                                                           |
| `AssessmentSession` | `express-mysql-session` 익명 브라우저 세션 저장소(`session_id`, 만료 시각 `expires`, 직렬화된 `data`). `AssessmentHistory.session_id`와 논리적으로 연결하며 외래 키는 두지 않는다                                                                                                           |
| `JudgementSession`  | 판정 세션 ID(UUID), 고정한 정책 릴리스 ID, 발급한 추가 질문 ID 목록(`issued_question_ids`), 마지막 판정 입력(`last_input`), 생성·만료 시각(24시간, ADR-0010). 브라우저 세션(`AssessmentSession`)과 별개다                                                                                   |
| `DebugTrace`        | 단일 앱 DB에 통합된 판정 실행 추적 테이블. `trace_id`(PK), 추적용 `policy_release_id`, 시작 시각, 전체 소요 시간(ms), 최종 결과, 단계별 이벤트 배열(`events_json`: `[{ stage, occurredAt, durationMs, errorCode }]`). `AssessmentHistory`와는 외래 키 없이 `trace_id`로만 느슨하게 연결한다 |

### 이력 보관 및 디버깅 원칙

- **판정 스냅샷 & 소프트 삭제:** 판정마다 이력 행 하나를 추가해 이후 정책 변경과 무관하게 당시 입력·결과·근거를 재현한다. 삭제는 `deleted_at` 기록으로 처리한다.
- **느슨한 연결과 장애 격리:** `DebugTrace`는 판정 이력 저장 트랜잭션과 분리된 비동기 경로로 기록하며 외래 키를 두지 않는다. 디버깅 기록이 실패하거나 지연되어도 사용자 판정 응답과 이력 저장은 정상 완료된다.

---

## 3. AI 유지보수와 수정안 (2개 테이블)

```mermaid
erDiagram
    POLICY_RELEASE ||--o{ MAINTENANCE_RUN : baseline
    MAINTENANCE_RUN ||--o{ CHANGE_PROPOSAL_VERSION : proposes
    CHANGE_PROPOSAL_VERSION |o--o{ MAINTENANCE_RUN : revalidates
    CHANGE_PROPOSAL_VERSION o|--o| POLICY_RELEASE : originates

    MAINTENANCE_RUN {
        char_36 id PK
        char_36 baseline_release_id FK
        enum status "QUEUED|RUNNING|DONE|ERROR"
        enum result "VALIDATED|NO_CHANGE|ESCALATED|FAILED NULL"
        varchar_191 error_code "NULL"
        varchar_32 input_kind "NULL"
        varchar_16 target "NULL"
        boolean approvable "NULL"
        text error_message "NULL"
        longtext report_text "NULL"
        json source_checks_json "NULL"
        json events_json "단계 이벤트 배열"
        json snapshots_json "비교 스냅샷 배열"
        char_36 revalidates_proposal_id FK "NULL"
        datetime started_at
        datetime finished_at "NULL"
    }
    CHANGE_PROPOSAL_VERSION {
        char_36 id PK
        char_36 maintenance_run_id FK
        int version "UNSIGNED"
        varchar_64 baseline_commit_sha
        json proposal_json
        longtext patch_text
        char_64 patch_sha256
        longtext report_text
        char_64 report_sha256
        boolean approvable "DEFAULT false"
        json validations_json "검증 시도 배열"
    }
```

| 개체                    | 주요 데이터                                                                                                                                                                                                                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MaintenanceRun`        | 실행 ID(AI `run_id`), 기준 릴리스 ID, 상태·결과, `input_kind`·`target`·`approvable`·`error_code`·`error_message`, 수정안 없는 실행의 보고서(`report_text`), 출처 점검 원문(`source_checks_json`), 단계 이벤트 배열(`events_json`), 비교 스냅샷 목록(`snapshots_json`), 재검증 대상 수정안 ID(`revalidates_proposal_id`) |
| `ChangeProposalVersion` | 실행 ID와 수정안 버전 순번(`(maintenance_run_id, version)` 고유), 검증 기준 커밋, `proposal.json` 전체(`proposal_json`), diff 본문(`patch_text`)과 SHA-256, 변경 보고서 본문(`report_text`)과 SHA-256, 승인 가능 여부(`approvable`), 검증 시도 목록(`validations_json`)                                                 |

### 상태 전이와 안전 장치

- **단일 진행 실행 직렬화:** 새 실행 시작 시 InnoDB 트랜잭션 안에서 `SELECT ... FOR UPDATE`로 잠그고 `status IN ('QUEUED', 'RUNNING')` 행이 없는지 확인해 동시 실행을 차단한다. 별도의 잠금 테이블(`policy_operation_lock`) 없이 상태를 단일 원천으로 관리한다.
- **실행 상태 및 이벤트 동기화(#387):** AI 상태 알림은 신호일 뿐이며, BE는 AI `GET /runs/{id}`를 다시 읽어 상태·결과·메타데이터와 단계 이벤트(`events_json`, `seq` 기준 멱등 병합)를 저장한다. `input_kind`·`target`은 계약 허용 값을 `CHECK` 제약으로 검증한다.
- **수정안 및 스냅샷 저장(#388):** 실행이 `DONE`이고 결과가 `VALIDATED`·`FAILED`이면 `GET /runs/{id}/proposal`·`/diff`·`/report`를 회수해 diff SHA-256과 계약을 검증한 뒤, `ChangeProposalVersion`(검증 시도 `validations_json` 포함), `MaintenanceRun.snapshots_json`, 신규 `SourceSnapshot`을 한 트랜잭션으로 저장한다.
- **승인 가능의 원천(#388):** 수정안 단위의 원천은 `ChangeProposalVersion.approvable`이며 AI `proposal.json`이 준 값만 담는다(BE가 참으로 바꾸지 않는다).

---

## 4. 스키마 단순화 요약 (34 ➔ 17 테이블)

마이그레이션 `20261209100000_simplify_schema`에서 34개 테이블(별도 디버깅 DB 2개 포함)을 단일 앱 DB **17개 테이블**로 단순화했다.

- **불변 스냅샷 하위 테이블 JSON 통합 (8개 제거):**
  - `ingredient` · `medication_ingredient` ➔ `medication_version.ingredients_json`
  - `regulation_target_ingredient` · `regulation_evidence` ➔ `regulation_version.target_ingredients_json`, `regulation_version.evidence_json`
  - `release_coverage` ➔ `policy_release.coverage_json`
  - `maintenance_run_event` · `run_snapshot` ➔ `maintenance_run.events_json`, `maintenance_run.snapshots_json`
  - `validation_attempt` ➔ `change_proposal_version.validations_json`
- **단일 컬럼 앵커 제거 (1개 제거):** `country_regulation` 제거(`regulation_version.regulation_id` 직접 보관 및 인덱스 보강).
- **별도 디버깅 DB 통합 (1개 제거 + DB 통합):** `mysql-debug`와 `debug_event`를 제거하고 앱 DB에 `debug_trace`(`events_json` 포함) 1개 테이블로 통합.
- **미구현 API 선행 테이블 정리 (7개 제거):** HTTP 경로가 아직 없는 `user_account`, `login_identity`, `access_grant`, `history_access_audit`, `review_decision`, `deployment_attempt`, `policy_operation_lock` 제거(해당 기능 구현 시점에 맞춰 재도입).

---

## 5. 현재 구현 현황과 남은 범위

- **구현 완료:**
  - 본 문서의 전체 단일 MySQL Prisma 스키마(`be/prisma/schema.prisma`, 17개 테이블)와 마이그레이션.
  - 의약품 카탈로그 적재·검색·상세, 검토 품목·규정·근거·커버리지(`coverage_json`) 정책 릴리스 적재 및 결정론적 판정.
  - 익명 브라우저 세션(`AssessmentSession`) 기반의 조회 기록 저장·목록·상세·소프트 삭제(`AssessmentHistory`), 24시간 만료 판정 세션(`JudgementSession`), 단일 앱 DB의 비동기 실행 추적(`DebugTrace`).
  - AI 유지보수 실행 상태·이벤트·수정안·검증 시도·원문 스냅샷 동기화(`POST /internal/maintenance-runs/notifications`) 및 시연용 읽기 전용 유지보수 실행 조회(`GET /api/maintenance-runs*`).
- **미구현 (후속 확장 범위):**
  - 카카오 로그인 기반 사용자 계정 및 익명 브라우저 세션 조회 기록 이관(`/api/auth/*`).
  - 관리자 권한 확인과 열람 감사를 거치는 유지보수 실행 시작·수정안 승인/반려·배포 실행 HTTP 경로(`be/src/review/`).

- 데모 관점의 적용 범위 변화: [데모 적용 범위](../archive/architecture/backend-demo-erd.md)
