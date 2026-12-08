# 약과 전체 백엔드 ERD

약과의 의약품 카탈로그, 판정 정책, 사용자 이력, 내부 디버깅, AI 유지보수·배포를 연결하는 논리 모델이다. 식약처 수집 원본은 `CatalogEntry`에 두고, 판정에 쓰는 품목·규정 버전은 Git `data/policies/`의 검토된 JSON에서 적재해 `PolicyRelease`에 고정한다. 애플리케이션 MySQL에 제품·정책·사용자·운영 상태를 두고, 디버깅 기록은 별도 DB에 둔다.

- 참고: [인터랙티브 ERD (`backend-erd.erd.json`, VS Code ERD Editor)](./backend-erd.erd.json) · [BE 구조 #9](https://github.com/WooDDANG/yakgwa/issues/9) · [유지보수 #8](https://github.com/WooDDANG/yakgwa/issues/8) · [ADR-0005](../adr/0005-web-policy-release-and-recovery.md) · [ADR-0006](../adr/0006-git-policy-source-and-release-loading.md)

---

## 1. 카탈로그와 정책 릴리스

```mermaid
erDiagram
    %% 의약품 카탈로그 및 성분
    CATALOG_IMPORT ||--o{ CATALOG_ENTRY : imports
    MEDICATION ||--o{ CATALOG_ENTRY : collected_as
    MEDICATION ||--o{ MEDICATION_VERSION : versions
    CATALOG_ENTRY ||--o{ MEDICATION_VERSION : reviewed_from
    MEDICATION_VERSION ||--|{ MEDICATION_INGREDIENT : contains
    INGREDIENT ||--o{ MEDICATION_INGREDIENT : identifies

    %% 국가 규정 및 원문 근거
    COUNTRY_REGULATION ||--o{ REGULATION_VERSION : versions
    REGULATION_VERSION ||--o{ REGULATION_TARGET_INGREDIENT : targets
    INGREDIENT ||--o{ REGULATION_TARGET_INGREDIENT : targeted
    SOURCE_DOCUMENT ||--o{ SOURCE_SNAPSHOT : captures
    REGULATION_VERSION ||--|{ REGULATION_EVIDENCE : cites
    SOURCE_SNAPSHOT ||--o{ REGULATION_EVIDENCE : supports

    %% 정책 릴리스 및 환경 활성화
    POLICY_RELEASE ||--o{ RELEASE_MEDICATION : pins
    MEDICATION_VERSION ||--o{ RELEASE_MEDICATION : selected
    POLICY_RELEASE ||--o{ RELEASE_REGULATION : pins
    REGULATION_VERSION ||--o{ RELEASE_REGULATION : selected
    POLICY_RELEASE ||--o{ RELEASE_COVERAGE : declares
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
        varchar_32 item_code FK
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
    }
    INGREDIENT {
        varchar_191 id PK
        varchar_191 who_inn UK
    }
    MEDICATION_INGREDIENT {
        char_36 id PK
        char_36 medication_version_id FK
        varchar_191 ingredient_id FK
        decimal amount "DECIMAL(20,8) NULL"
        varchar_191 amount_unit "NULL"
        decimal basis_quantity "DECIMAL(20,8)"
        varchar_191 basis_unit
        decimal percentage "DECIMAL(11,8) NULL"
    }
    COUNTRY_REGULATION {
        varchar_191 id PK
    }
    REGULATION_VERSION {
        char_36 id PK
        varchar_191 regulation_id FK
        char_64 content_sha256
        char_2 country_code
        enum direction "IMPORT|EXPORT"
        date effective_from
        date effective_to "NULL"
        enum target_type "ALL|MEDICATION_CLASS|INGREDIENTS|DESTINATION_CLASS"
        enum target_medication_class "PRESCRIPTION|OTC NULL"
        enum target_destination_class "PRESCRIPTION_CATEGORY|OTHER|UNREVIEWED NULL"
        varchar_191 ingredient_group_name "NULL"
        varchar_191 rule_type
        json parameters
        json next_actions "NULL"
    }
    REGULATION_TARGET_INGREDIENT {
        char_36 regulation_version_id PK,FK
        varchar_191 ingredient_id PK,FK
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
    REGULATION_EVIDENCE {
        char_36 id PK
        char_36 regulation_version_id FK
        char_36 source_snapshot_id FK
        text locator
    }
    POLICY_RELEASE {
        char_36 id PK
        varchar_64 policy_commit_sha UK
        date reviewed_on
        enum creation_path "INITIAL_SEED|CHANGE_PROPOSAL"
        char_36 origin_change_proposal_version_id UK,FK "NULL"
        enum origin_review_outcome FK "DEFAULT APPROVED"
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
    RELEASE_COVERAGE {
        char_36 policy_release_id PK,FK
        char_2 country_code PK
        enum area PK "CUSTOMS|PHARMACEUTICAL|CONTROLLED_SUBSTANCE"
        enum status "REVIEWED|PARTIAL|UNSUPPORTED|STALE"
    }
    SERVICE_ENVIRONMENT {
        varchar_191 id PK
        char_36 active_release_id FK "NULL"
        int activation_generation "UNSIGNED DEFAULT 0"
    }
```

| 개체                                                        | 식별자와 주요 데이터                                                                                                                                                                                                                            |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CatalogImport` · `CatalogEntry`                            | 수집 ID, 원본 위치·해시, 수집일, 제공 기관. 수집 행마다 품목기준코드, 원본 상품명·업체명·허가 상태(`permit_status`)·원본 전문/일반 구분(`prescription_class_raw`)·제형, 허가 용법·용량과 성분명 원문                                            |
| `Medication` · `MedicationVersion`                          | 품목기준코드 고유, 검토 품목 버전 ID, 내용 해시, 대조한 `CatalogEntry`, 상품명·업체명·제형·효능 분류(`category`)·이미지 URL(`image_url`), 전문/일반 구분(필수), 1일 최대 복용량 수량·단위(선택), 나라별 목적지 분류 JSON(`destination_classes`) |
| `Ingredient` · `MedicationIngredient`                       | 표준 성분 ID와 WHO INN, 품목 버전과 성분 연결, 함량 값·단위와 기준 수량·단위, 함유 비율 %(선택)                                                                                                                                                 |
| `CountryRegulation` · `RegulationVersion`                   | 규정 ID, 개정 버전 ID, 내용 해시, 국가·반입/반출 방향, 시행 시작일·종료일, 적용 대상 유형, 대상 전문/일반 구분, 대상 목적지 분류(`target_destination_class`), 성분군 표시명, 규칙 종류와 파라미터, 판정 상태별 다음 행동 JSON(`next_actions`)   |
| `RegulationTargetIngredient`                                | 규정 버전과 대상 성분 연결. 적용 대상 유형이 `INGREDIENTS`인 규정 버전만 가진다.                                                                                                                                                                |
| `SourceDocument` · `SourceSnapshot` · `RegulationEvidence`  | 공식 문서 ID·기관·URL, 수집 시각·원문 위치·해시, 규정 버전별 조항·표·페이지 위치                                                                                                                                                                |
| `PolicyRelease` · `ReleaseMedication` · `ReleaseRegulation` | 릴리스 ID, 머지 커밋 SHA(고유), 검토 기준일, 생성 경로, 원본 수정안 버전(고유, 선택)·원본 검토 결과(`origin_review_outcome`, 기본 `APPROVED`), 선택된 품목·규정 버전                                                                            |
| `ReleaseCoverage`                                           | 릴리스 ID, 나라 코드, 규제 영역(세관·의약품·통제 성분)별 coverage 상태(`REVIEWED`·`PARTIAL`·`UNSUPPORTED`·`STALE`). 적지 않은 나라·영역은 `UNSUPPORTED`로 본다.                                                                                 |
| `ServiceEnvironment`                                        | 환경 ID, 활성 릴리스 ID, 전환 세대 번호. 최초 활성화 전에는 활성 ID가 비어 있고 세대 번호는 0이다.                                                                                                                                              |

### 무결성 및 릴리스 제약

- **검토 품목과 원본의 일치.** `MedicationVersion(medication_id, catalog_entry_id)`가 `CatalogEntry(medication_id, id)`의 고유 키를 참조하도록 복합 외래 키를 둔다.
- **품목당 단일 버전 고정:** `ReleaseMedication`은 `policy_release_id`, `medication_id`, `medication_version_id`를 보관한다. `(policy_release_id, medication_id)`에 `UNIQUE` 제약을 걸어 한 릴리스에서 품목당 한 버전만 선택한다. `(medication_id, medication_version_id)`는 `MedicationVersion`의 같은 조합을 참조하는 복합 외래 키이며, `MedicationVersion`에도 해당 조합의 `UNIQUE` 제약을 두어 다른 품목의 버전 연결을 원천 차단한다.
- **시간대별 규정 개정본:** 같은 규정의 시간대별 개정본은 한 릴리스에 함께 넣을 수 있다. 단, 같은 규정 ID에서 적용 기간이 겹치는 버전은 발행 검증에서 걸러낸다.
- **불변성과 판정 기준:** 발행한 `PolicyRelease`와 품목·규정 버전 연결, 연결된 버전·성분 매핑·근거는 불변으로 다룬다. 판정은 실행본이 고정한 릴리스의 데이터만 읽는다. 정책 릴리스 ID와 사용한 검토 품목 버전 ID를 판정 결과에 기록한다.
- **함량 합산 및 `UNKNOWN` 처리:**
  - 적용한 함량과 단위는 품목 버전에서 읽고, 기준 수량은 양수로 검증한다.
  - 동일 WHO INN 성분 중 정책이 요구하는 성분 형태와 단위로 검증된 환산이 가능한 양을 합산한다. 자료가 모자라면 확정 총량과 확인된 소계를 구분한다. 누락분이 총량을 줄일 수 없는 상한 기준에서 소계만으로 초과가 확정되면 정책이 정한 판정을 반환한다.
  - 정책은 근거가 확인된 적용 범위를 명시한다. 다른 규정이 조회되어도 적용 범위나 판정에 필요한 값이 확인되지 않은 기준은 이유와 함께 `UNKNOWN`으로 처리한다. 며칠분 기준의 허가 용법·용량은 적용 조건이 확인된 경우 사용하고, 개인 처방 용량이 필요한 경우 해당 품목의 추가 답변을 사용한다. 정책 저장소 조회 장애는 HTTP `503`으로 처리한다.

### Git 원본에서 적재

규정, 원문 근거, 검토 품목 데이터의 정본은 Git `data/policies/`의 `regulations/`, `medications/`, `sources/`다. [ADR-0005](../adr/0005-web-policy-release-and-recovery.md)의 반영 작업이 머지 커밋의 JSON을 한 트랜잭션으로 적재하고, 그 커밋에 대응하는 `PolicyRelease` 하나를 만든다. 롤백은 이전 릴리스를 다시 활성화한다. ([ADR-0006](../adr/0006-git-policy-source-and-release-loading.md))

- **버전 행 대응(멱등 적재):** 규정과 검토 품목 항목은 안정 ID를 가진다. 적재 시 정규화한 내용의 해시가 직전 버전과 다르면 새 `RegulationVersion` 또는 `MedicationVersion`을 만들고, 같으면 기존 행을 릴리스에 다시 연결한다. 같은 커밋을 다시 적재해도 행이 늘지 않는다.
- **식약처 원본과 검토 버전 분리:** `CatalogEntry`는 검색 후보와 검토 자료로만 쓴다. `MedicationVersion`은 검토할 때 대조한 `CatalogEntry`를 기록하며, 두 값이 다르면 검토 버전이 판정 기준이다. 검토 품목 데이터에 없는 검색 가능 품목은 정책 근거 부족으로 `UNKNOWN`과 이유를 반환한다.
- **Git의 원본 행 식별.** 검토 품목 데이터는 원본 파일의 SHA-256과 품목기준코드를 함께 기록한다. `CatalogImport`의 파일 해시와 `CatalogEntry`의 (수집 ID, 품목기준코드)에 각각 고유 제약을 두고, 동일 수집본 재적재 시 기존 행을 재사용한다. 적재 시 두 값으로 대조한 불변 원본 행을 찾고, 원본 행이 없거나 일치하지 않으면 해당 릴리스 적재를 실패 처리한다. 원본 참조도 검토 품목 내용 해시에 포함한다.
- **규정 적용 대상:** `RegulationVersion`의 적용 대상 유형(`RegulationTargetType`)은 `ALL`, `MEDICATION_CLASS`, `INGREDIENTS`, `DESTINATION_CLASS` 중 하나다. `MEDICATION_CLASS`는 대상 전문/일반 구분을 가지고, `DESTINATION_CLASS`는 `DestinationClassTarget` enum(`PRESCRIPTION_CATEGORY`, `OTHER`, `UNREVIEWED`)을 `target_destination_class`에 가진다. `INGREDIENTS`는 `RegulationTargetIngredient`에 한 개 이상의 성분을 가진다. 다른 유형은 대상 성분 행을 가지지 않으며, 이 일관성은 적재 시 스키마 검증으로 확인한다.
- **성분군 전개:** 향정신성의약품·마약류·각성제 원료 같은 성분군은 Git JSON의 재사용 정의다. 적재 시 성분 목록으로 펼쳐 `RegulationTargetIngredient`에 넣고, 표시용 이름만 규정 버전에 남긴다. 성분군 구성원이 바뀌면 해당 성분군을 쓰는 규정의 내용 해시가 바뀌어 새 규정 버전이 생성된다.
- **원문 스냅샷 연결:** HTML·PDF 원문은 Git 밖 파일 저장소에 두고, Git의 근거 항목과 `SourceSnapshot`은 원문 해시로 연결한다.

---

## 2. 사용자 이력, 세션과 운영자 열람

```mermaid
erDiagram
    USER_ACCOUNT ||--o{ LOGIN_IDENTITY : links
    USER_ACCOUNT |o--o{ ASSESSMENT_HISTORY : owns
    USER_ACCOUNT ||--o| ACCESS_GRANT : holds
    USER_ACCOUNT ||--o{ HISTORY_ACCESS_AUDIT : performs
    POLICY_RELEASE ||--o{ ASSESSMENT_HISTORY : evaluates
    POLICY_RELEASE ||--o{ JUDGEMENT_SESSION : pins
    ASSESSMENT_HISTORY o|--o{ HISTORY_ACCESS_AUDIT : inspected

    USER_ACCOUNT {
        char_36 id PK
        datetime created_at
    }
    LOGIN_IDENTITY {
        char_36 id PK
        char_36 user_id FK
        enum provider "KAKAO"
        varchar_191 provider_subject
    }
    ACCESS_GRANT {
        char_36 user_id PK,FK
        datetime granted_at
        datetime revoked_at "NULL"
    }
    ASSESSMENT_HISTORY {
        char_36 id PK
        varchar_128 session_id
        char_36 user_id FK "NULL"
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
    HISTORY_ACCESS_AUDIT {
        char_36 id PK
        char_36 reviewer_id FK
        char_36 assessment_history_id FK "NULL"
        char_36 filter_user_id "NULL"
        enum action "LIST|DETAIL"
        datetime accessed_at
    }
    JUDGEMENT_SESSION {
        char_36 id PK
        char_36 policy_release_id FK
        json issued_question_ids
        json last_input
        datetime created_at
        datetime expires_at
    }
    ASSESSMENT_SESSION {
        varchar_128 session_id PK
        int expires "UNSIGNED"
        mediumtext data "NULL"
    }
```

| 개체                                 | 식별자와 주요 데이터                                                                                                                                                                                                                                             |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UserAccount` · `LoginIdentity`      | 약과 사용자 ID, 로그인 제공자와 제공자 식별자 조합의 고유 키. 카카오 연동을 첫 제공자로 둔다.                                                                                                                                                                    |
| `AssessmentHistory`                  | 이력 ID, 브라우저 세션 ID(`session_id`), 사용자 ID(`user_id`, 비로그인 시 `NULL`), 릴리스 ID, 요청 추적 ID, 출발·목적지 국가(`origin`·`destination`), 실행·삭제 시각, 당시 표준 입력과 결과·근거 스냅샷                                                          |
| `AssessmentSession`                  | `express-mysql-session` 익명 브라우저 세션 저장소(`session_id`, 만료 시각 `expires`, 직렬화된 `data`). `AssessmentHistory.session_id`로 논리적으로 연결하며 외래 키는 두지 않는다.                                                                               |
| `JudgementSession`                   | 판정 세션 ID(`id`, UUID), 고정한 정책 릴리스 ID(`policy_release_id`), 발급한 추가 질문 ID 목록(`issued_question_ids` JSON), 마지막 판정 입력(`last_input` JSON), 생성·만료 시각(24시간, ADR-0010). 조회 기록을 묶는 브라우저 세션(`AssessmentSession`)과 별개다. |
| `AccessGrant` · `HistoryAccessAudit` | 사용자별 권한(1:0..1, 부여 시각 `granted_at`·회수 시각 `revoked_at`), 목록·상세 열람의 수행자, 대상 이력 또는 검색 조건, 열람 시각                                                                                                                               |

### 이력 보관 및 권한 원칙

- **판정 스냅샷:** 판정마다 이력 행 하나를 추가한다. 선택 품목·수량, 추가 답변, 결과와 원문 근거를 스냅샷으로 남겨 이후 정책 변경과 무관하게 당시 결과를 표시한다.
- **소프트 삭제:** 삭제는 `deleted_at` 기록으로 처리한다. 일반 사용자는 본인의 미삭제 이력만 조회할 수 있고, 운영진은 삭제된 건을 포함한 전체 이력을 조회할 수 있다. 보관 기간과 물리 삭제 시점은 실제 서비스 공개 전 운영 정책에서 정한다.
- **운영진 권한과 감사 로그:** 운영진은 하나의 `AccessGrant`로 전체 판정 이력 열람과 `ReviewDecision`의 수정안 승인·반려 권한을 함께 부여받는다. 이력 목록·상세 및 승인·반려 API는 호출 시 현재 권한을 확인한다.
- **민감정보 최소화:** 전체 조회와 상세 열람은 `HistoryAccessAudit`에 수행자, 대상 ID, 시각, 필요한 조회 조건만 남긴다. 소지 의약품 목록과 처방·복용 답변 원문은 판정 이력에서만 관리한다.

---

## 3. 디버깅 DB (별도 DB)

```mermaid
erDiagram
    DEBUG_TRACE ||--o{ DEBUG_EVENT : records

    DEBUG_TRACE {
        string trace_id PK
        string policy_release_id
        datetime started_at
        int duration_ms
        string outcome
    }
    DEBUG_EVENT {
        string id PK
        string trace_id FK
        string stage
        datetime occurred_at
        int duration_ms
        string error_code
    }
```

- **느슨한 연결:** 애플리케이션 DB와 디버깅 DB는 요청 추적 ID(`trace_id`)로만 연결한다. 디버깅 DB의 `policy_release_id`는 추적용 값이며 애플리케이션 DB에 대한 외래 키를 설정하지 않는다.
- **민감정보 격리:** 디버깅 DB는 실행 정보 위주로 저장하며 별도 보관 기간을 적용한다. 운영 화면에서 실제 약 목록과 처방·복용 답변이 필요하면 운영진 권한을 확인한 뒤 애플리케이션 DB의 판정 이력을 읽는다.
- **장애 격리:** 판정 이력 저장은 애플리케이션 DB 트랜잭션에서 완료하고, 디버깅 기록은 별도 경로로 저장한다. 기록 지연이나 실패는 운영 지표에 남기며, 디버깅 DB 장애 중에도 사용자 판정 응답과 이력 저장은 정상 처리한다.

---

## 4. AI 유지보수와 배포

```mermaid
erDiagram
    %% 유지보수 실행 및 변경 제안
    POLICY_RELEASE ||--o{ MAINTENANCE_RUN : baseline
    MAINTENANCE_RUN ||--o{ RUN_SNAPSHOT : observes
    MAINTENANCE_RUN ||--o{ MAINTENANCE_RUN_EVENT : logs
    USER_ACCOUNT |o--o{ MAINTENANCE_RUN : starts
    SOURCE_DOCUMENT ||--o{ RUN_SNAPSHOT : scopes
    SOURCE_SNAPSHOT ||--o{ RUN_SNAPSHOT : input
    MAINTENANCE_RUN ||--o{ CHANGE_PROPOSAL_VERSION : proposes
    CHANGE_PROPOSAL_VERSION |o--o{ MAINTENANCE_RUN : revalidates

    %% 검증 · 승인 · 릴리스 생성
    CHANGE_PROPOSAL_VERSION ||--o{ VALIDATION_ATTEMPT : validates
    CHANGE_PROPOSAL_VERSION ||--o| REVIEW_DECISION : reviewed
    CHANGE_PROPOSAL_VERSION o|--o| POLICY_RELEASE : originates
    REVIEW_DECISION |o--o{ POLICY_RELEASE : authorizes
    USER_ACCOUNT ||--o{ REVIEW_DECISION : decides

    %% 배포 · 복구 · 직렬화 잠금
    REVIEW_DECISION ||--o{ DEPLOYMENT_ATTEMPT : authorizes
    SERVICE_ENVIRONMENT ||--o{ DEPLOYMENT_ATTEMPT : deploys
    POLICY_RELEASE o|--o{ DEPLOYMENT_ATTEMPT : targets
    POLICY_RELEASE o|--o{ DEPLOYMENT_ATTEMPT : previously_active
    MAINTENANCE_RUN |o--o| POLICY_OPERATION_LOCK : locks
    DEPLOYMENT_ATTEMPT |o--o| POLICY_OPERATION_LOCK : locks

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
        char_36 started_by_id FK "NULL"
        char_36 revalidates_proposal_id FK "NULL"
        datetime started_at
        datetime finished_at "NULL"
    }
    MAINTENANCE_RUN_EVENT {
        char_36 maintenance_run_id PK,FK
        int seq PK "UNSIGNED"
        datetime occurred_at
        varchar_32 stage
        text message
    }
    RUN_SNAPSHOT {
        char_36 maintenance_run_id PK,FK
        varchar_191 source_document_id PK,FK
        char_36 source_snapshot_id FK
        enum role PK "PREVIOUS|CURRENT"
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
    }
    VALIDATION_ATTEMPT {
        char_36 id PK
        char_36 change_proposal_version_id FK
        enum kind "BASELINE|CODE_PATCH|SANDBOX|GROUND_TRUTH"
        datetime started_at
        datetime finished_at "NULL"
        boolean passed "NULL"
        json result_json "NULL"
        char_64 result_sha256 "NULL"
    }
    REVIEW_DECISION {
        char_36 id PK
        char_36 change_proposal_version_id UK,FK
        char_36 reviewer_id FK
        varchar_64 baseline_commit_sha
        char_64 patch_sha256
        enum outcome "APPROVED|REJECTED"
        text reason
        datetime decided_at
    }
    DEPLOYMENT_ATTEMPT {
        char_36 id PK
        char_36 review_decision_id FK
        varchar_191 environment_id FK
        int attempt_number "UNSIGNED"
        char_36 target_release_id FK "NULL"
        char_36 previous_release_id FK "NULL"
        int starting_generation "UNSIGNED"
        int applied_generation "UNSIGNED NULL"
        int pull_request_number "UNSIGNED NULL"
        varchar_64 pull_request_head_sha "NULL"
        boolean ci_passed "NULL"
        boolean merged "NULL"
        varchar_64 merge_commit_sha "NULL"
        enum status "RUNNING|COMPLETED|FAILED"
        text failure_reason "NULL"
        enum recovery "RESTORED|FAILED|STALE NULL"
        datetime activated_at "NULL"
        datetime restored_at "NULL"
        datetime started_at
        datetime finished_at "NULL"
    }
    POLICY_OPERATION_LOCK {
        int id PK "UNSIGNED CHECK id=1"
        char_36 maintenance_run_id UK,FK "NULL"
        char_36 deployment_attempt_id UK,FK "NULL"
    }
```

| 개체                             | 주요 데이터                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MaintenanceRun` · `RunSnapshot` | 실행 ID(AI의 `run_id`)·상태·기준 릴리스, 입력 종류(`input_kind`)·대상(`target`)·승인 가능(`approvable`)·실행 오류 메시지(`error_message`), 시작한 관리자(`started_by_id`, 관리자 경로로 시작했을 때만), 수정안 버전이 없는 실행 결과의 변경 보고서(`report_text`), 재검증 실행이 다시 검증하는 원래 수정안 버전(`revalidates_proposal_id`, 비울 수 있음), 실행에서 비교한 문서·스냅샷과 그 역할(`PREVIOUS` 또는 `CURRENT`) |
| `MaintenanceRunEvent`            | 실행 ID와 순번(AI 응답 `events` 배열의 위치, 0부터), 시각, 단계(`stage`), 메시지. (실행 ID, 순번)이 기본 키라 같은 이벤트를 다시 받아도 한 행만 남는다                                                                                                                                                                                                                                                                     |
| `ChangeProposalVersion`          | 실행 ID와 수정안 버전(실행마다 1번부터), 검증 기준 커밋, `proposal.json` 전체(`proposal_json`), diff 본문(`patch_text`)과 SHA-256, 변경 보고서 본문(`report_text`)과 SHA-256, 승인 가능(`approvable`)                                                                                                                                                                                                                      |
| `ValidationAttempt`              | 수정안 버전, 검증 종류, 시작·종료 시각, 통과 여부, AI가 준 검증 시도 항목(`result_json`)과 로그 해시(`result_sha256`)                                                                                                                                                                                                                                                                                                      |
| `ReviewDecision`                 | 검토한 수정안 버전(고유), 승인 시 고정한 기준 커밋 SHA(`baseline_commit_sha`)와 패치 해시(`patch_sha256`), 승인 또는 반려(`outcome`), 검토자, 결정 일시와 사유. `(change_proposal_version_id, outcome)` 고유 키로 `PolicyRelease`의 복합 외래 키 참조 대상이 된다                                                                                                                                                          |
| `DeploymentAttempt`              | 승인 기록, 대상 환경, 대상 릴리스와 시작 시점 활성 릴리스(각각 선택), 시작·적용 세대, PR 번호·head SHA, CI 결과, 머지 결과·커밋, 적용 상태, 실패 사유, 복구 결과, 활성화·복구 시각                                                                                                                                                                                                                                         |
| `PolicyOperationLock`            | 싱글톤 잠금 행(`id = 1`), 진행 중인 `maintenance_run_id`(고유, 선택), 진행 중인 `deployment_attempt_id`(고유, 선택). `policy_operation_lock_singleton` CHECK 제약으로 `id = 1`과 두 외래 키의 상호배타(`maintenance_run_id IS NULL OR deployment_attempt_id IS NULL`)를 DB 수준에서 강제한다                                                                                                                               |

### 상태 전이와 안전 장치

- **스냅샷 비교 제약:** `RunSnapshot`은 `maintenance_run_id`, `source_document_id`, `source_snapshot_id`, `role`을 보관한다. `(maintenance_run_id, source_document_id, role)`에 `UNIQUE` 제약을 두고, `(source_document_id, source_snapshot_id)`는 `SourceSnapshot`의 같은 조합을 참조하는 복합 외래 키로 묶어 문서와 스냅샷의 불일치를 막는다. 처음 수집한 문서는 `CURRENT` 스냅샷만 가진다.
- **실행 상태 저장(#387):** AI의 상태 알림은 "바뀌었다"는 신호일 뿐이다. BE는 알림을 받으면(또는 알림 없이 실행 ID로 조회해) AI `GET /runs/{id}`를 다시 읽어 `MaintenanceRun`의 상태·결과·`approvable`·`input_kind`·`target`·`error_message`와 `MaintenanceRunEvent`를 저장한다. 끝난 실행(`DONE`·`ERROR`)은 종료 시각을 남기고 잠금을 풀며 이후 바뀌지 않는다. `input_kind`(`'scenario'`, `'official_sources'`, `'check_result'`, `'deltas'`, `'deltas_v2'`, `'revalidation'`)·`target`·`stage`는 계약(`contracts/maintenance-run.schema.json`)의 값만 `CHECK`로 받고, 이미 있던 행을 위해 `input_kind`·`target`은 비워 둘 수 있다.
- **수정안 저장(#388):** 실행이 `DONE`이 되면 BE는 산출물을 AI에서 받아 저장한다. 결과가 검증 통과(`VALIDATED`)·검증 실패(`FAILED`)면 `GET /runs/{id}/proposal`·`/diff`·`/report`로 `ChangeProposalVersion`(버전 1)과 `ValidationAttempt`(`proposal.json`의 `validation_attempts`), `RunSnapshot`(`snapshots`의 `new_hash`는 `CURRENT`, `previous_hash`는 `PREVIOUS`)을 한 트랜잭션으로 만든다. 그 밖의 결과(변경 없음·사람 확인 필요)는 변경 보고서만 `MaintenanceRun.report_text`에 남긴다. 받은 diff의 SHA-256(받은 바이트 기준)이 `proposal_hash`와 다르거나(`proposal_hash`가 `null`이면 diff가 비어 있어야 한다) 수정안이 계약·실행과 맞지 않으면(검증 실패 수정안은 `approvable`이 와도 승인 불가로 저장한다) 아무것도 저장하지 않고 실행을 `ERROR`로 바꾼다(`error_code`에 까닭). 같은 실행의 수정안을 다시 받아도 버전은 늘지 않는다. 재검증 실행의 수정안도 그 실행에서 1번부터 붙고 `revalidates_proposal_id`로 원래 수정안과 잇는다. BE에 없는 원문 스냅샷은 AI `GET /snapshots/{sha256}`로 받아 해시를 확인한 뒤 `SourceSnapshot`(`source_location`은 `sha256:<해시>`)으로 넣는다. 원문 바이트는 BE에 저장하지 않고, 출처 문서(`SourceDocument`)가 BE에 없으면 저장하지 않는다.
- **승인 가능의 원천(#388):** 수정안 단위의 원천은 `ChangeProposalVersion.approvable`이다. 값은 AI `proposal.json`의 `approvable`이며 BE가 참으로 바꾸지 않는다. `MaintenanceRun.approvable`은 실행 상태 알림이 준 실행 단위 표시이고, 수정안을 저장하면서 수정안 버전의 값으로 맞춘다. 두 값이 다르면 더 낮은 쪽(승인 불가)으로 저장한다.
- **불변 결정과 재제출:** 수정안을 다시 제출하거나 검증을 재시도하면 각각 새 버전 또는 새 시도를 남긴다. `ReviewDecision`은 `change_proposal_version_id`에 `UNIQUE` 제약을 두어 수정안 버전마다 결정 하나만 남기며, 기록한 결정은 바꾸지 않는다. 결정을 번복하려면 수정안의 새 버전을 제출해 다시 검토받는다. 승인 기록은 검증된 수정안 버전에 연결한다.
- **릴리스 출처 추적과 배포 시도 생성:** `PolicyRelease`는 생성 경로(`creation_path`)를 명시한다. `(origin_change_proposal_version_id, origin_review_outcome)` 복합 외래 키가 `ReviewDecision(change_proposal_version_id, outcome)`을 참조하고, `policy_release_origin_matches_creation_path` CHECK 제약이 `origin_review_outcome = 'APPROVED'` 및 `INITIAL_SEED`일 때 `origin_change_proposal_version_id IS NULL`, `CHANGE_PROPOSAL`일 때 `IS NOT NULL`을 DB 수준에서 강제한다. 이 컬럼에 `UNIQUE` 제약을 두어 수정안 버전 하나에서 릴리스가 최대 하나만 나오게 한다(시드 릴리스의 `NULL`은 여러 개 허용). 배포 시도는 결정 상태가 승인일 때 승인 기록과 대상 환경으로 먼저 생성해, 머지 전 CI 실패나 릴리스 적재 실패도 같은 시도에 기록한다. PR 머지와 적재로 `PolicyRelease`가 준비되면 대상 릴리스를 연결하고, 활성 전환 전에 승인 기록과 대상 릴리스가 같은 수정안 버전을 참조하는지 검증한다.
- **중복 작업 차단.** 실행 중인 규정 변경 확인과 반영을 합쳐 서비스 전체에서 한 건만 허용한다. 두 진입점은 싱글톤 잠금 행 `PolicyOperationLock`(`id = 1`, `policy_operation_lock_singleton` CHECK 제약으로 `maintenance_run_id`와 `deployment_attempt_id`의 상호배타 강제)을 사용해 진행 중인 작업 확인과 작업 등록을 한 트랜잭션에서 처리한다. 승인과 최초 배포 시도는 함께 기록하며, 동일 승인 요청을 다시 받으면 권한 확인 후 기존 시도를 반환한다. 명시적인 재시도도 같은 잠금 아래 등록한다.
- **PR·CI·머지 추적.** 기준 커밋이나 패치 해시가 달라지면 재검증과 재승인이 필요하다. 별도 반영 작업은 승인한 수정안과 일치하는 PR head SHA의 필수 CI 통과를 확인하고 그 SHA를 지정해 머지한다. 실제 머지 커밋 SHA를 배포 대상으로 기록해 해당 커밋에서 실행본과 정책 데이터를 준비한다. PR·CI·머지 결과는 서버 적용 상태와 독립적으로 기록한다. 생성 전의 PR·머지·릴리스 정보와 적용 전의 적용 세대는 비워 둔다.
- **원자적 전환과 복구:** 배포 시도에는 시작 시점의 활성 릴리스 ID와 전환 세대 번호를 저장한다. 준비된 코드와 데이터의 상태 검사를 통과하면 두 값이 현재 환경 상태와 일치할 때만 활성 릴리스를 원자적으로 전환하고 세대 번호를 증가시킨다.
  - 실행본 교체 전(PR 검사·적재 등) 실패는 DB 활성 상태를 그대로 보존한다.
  - 실행본 교체 전에 사용자 요청을 중단한다. 환경별 실행본 교체와 복구는 직렬화하고, 잠금 안에서 시작 시점의 릴리스와 세대를 확인한 뒤 교체한다.
  - 실행본 교체 시작 후 실패하면 직전 정상 실행본과 활성 정책 릴리스를 함께 복구한다. DB 전환 전에는 시작 시점의 릴리스와 세대가 현재 값일 때 복구한다. 전환 후에는 해당 시도가 적용한 릴리스와 세대가 현재 값일 때만 이전 릴리스를 다시 활성화하고 세대를 증가시킨다. 활성 릴리스와 적용 세대는 같은 트랜잭션에 기록해 전환 결과를 재확인할 수 있게 한다.
  - 상태가 이미 바뀐 작업은 현재 배포를 건드리지 않고 중단 기록을 남긴다. 예상 릴리스로 정상 응답한 새 버전을 활성화하고 요청을 재개한 뒤 적용 완료를 기록한다. 복구 경로에서도 예상 버전의 정상 응답을 확인한 뒤 요청을 재개한다. 복구에 실패했거나 복구할 직전 정상 버전이 없으면 결과를 기록하고 요청 차단을 유지한다.
- **감사 기록(#295):** 배포 시도 하나에서 원문 스냅샷(`RunSnapshot`), 수정안(diff 본문·해시), 검증 결과(`ValidationAttempt`), 승인자·승인 시각, 기준 커밋과 머지 커밋(대상 릴리스), 이전 릴리스, 활성화·복구 시각(`activated_at`·`restored_at`)을 함께 읽는다(`policy-operations.ts`의 `readDeploymentAudit`).
- **산출물 저장:** 패치(diff)·변경 보고서·`proposal.json`·검증 시도 항목은 본문으로 DB에 저장하고(#388), 원문 스냅샷과 검증 로그 파일은 DB 밖에 두고 위치·해시로 추적한다. ([ADR-0005](../adr/0005-web-policy-release-and-recovery.md))
- **후속 범위:** 현재 `RunSnapshot`은 공식 원문 스냅샷만 참조한다. 식약처 카탈로그 변경을 유지보수 실행의 입력으로 쓰는 방식은 후속 범위다. ([식약처 동기화 #7](https://github.com/WooDDANG/yakgwa/issues/7))

---

## 5. 현재 구현 현황과 남은 범위

- **구현 완료:**
  - 본 문서의 전체 MySQL Prisma 스키마(`be/prisma/schema.prisma`)와 마이그레이션.
  - 의약품 카탈로그 적재·검색·상세, 검토 품목·규정·근거·`ReleaseCoverage` 정책 릴리스 적재 및 판정.
  - 익명 브라우저 세션(`AssessmentSession`) 기반의 조회 기록 저장·목록·상세·소프트 삭제(`AssessmentHistory`), 24시간 만료 판정 세션(`JudgementSession`), 별도 디버깅 DB(`DebugTrace`·`DebugEvent`) 비동기 기록.
  - AI 유지보수 실행 상태·이벤트·수정안·검증 시도·원문 스냅샷 동기화(`POST /internal/maintenance-runs/notifications`), 배포·잠금·감사 저장소(`repositories/policy-operations.ts`), 시연용 읽기 전용 유지보수 실행 조회(`GET /api/maintenance-runs*`).
- **미구현 (후속 범위):**
  - 카카오 로그인(`UserAccount`·`LoginIdentity`) 및 익명 브라우저 세션 조회 기록의 계정 이관.
  - 관리자 권한(`AccessGrant`)과 열람 감사(`HistoryAccessAudit`)를 거치는 유지보수 실행 시작·수정안 승인/반려(`ReviewDecision`)·배포 실행(`DeploymentAttempt`) HTTP 경로(`be/src/review/`).

- 데모 관점의 적용 범위 변화: [데모 적용 범위](../archive/architecture/backend-demo-erd.md)
