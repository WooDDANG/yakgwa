# 약과 전체 백엔드 ERD

약과의 의약품 카탈로그, 판정 정책, 조회 이력·세션, 판정 실행 디버깅, AI 유지보수 산출물, 일본 참조 데이터 및 판정 설계·검수 기록을 연결하는 단일 MySQL 논리 모델(**57개 테이블**)이다. 식약처 수집 원본과 파생값은 `CatalogEntry`·`CatalogEntryIngredient`에 두고, 판정에 쓰는 품목·규정·성분 분류·성분 연결표·일본 참조 데이터는 Git `data/policies/`의 검토된 JSON에서 적재해 `PolicyRelease`에 고정한다. 불변 스냅샷 하위 목록(품목 성분, 규정 대상 성분·근거, 릴리스 커버리지, 유지보수 이벤트·스냅샷·검증 시도, 디버깅 이벤트)은 부모 테이블의 JSON 컬럼으로 통합하고, 별도 디버깅 DB였던 `DebugTrace`도 단일 앱 DB로 통합했다.

- 테이블 구성 요약 (총 **57개 테이블**):
  1. 카탈로그, 규정, 원문 근거와 정책 릴리스: **12개** (`CatalogEntryIngredient` 추가, ADR-0014)
  2. 조회 이력, 세션과 판정 디버깅: **4개**
  3. AI 유지보수와 수정안: **2개**
  4. 일본 참조 데이터 묶음(ADR-0016): **16개** (`JpReferenceSet` + `jp_*` 참조 테이블 15개)
  5. 일본 판정 설계·검수 기록(ADR-0017, 엔진 비접근): **23개** (`jp_*` 설계·검수 테이블 23개)
- 참고: [핵심 운영 테이블 인터랙티브 ERD (`backend-erd.erd.json`, VS Code ERD Editor)](./backend-erd.erd.json) · [BE 구조 #9](https://github.com/WooDDANG/yakgwa/issues/9) · [유지보수 #8](https://github.com/WooDDANG/yakgwa/issues/8) · [ADR-0005](../adr/0005-web-policy-release-and-recovery.md) · [ADR-0006](../adr/0006-git-policy-source-and-release-loading.md) · [ADR-0014](../adr/0014-mfds-catalog-derived-fields-in-mysql.md) · [ADR-0015](../adr/0015-mfds-ingredient-links.md) · [ADR-0016](../adr/0016-jp-reference-data.md) · [ADR-0017](../adr/0017-jp-design-records.md)

---

## 1. 카탈로그, 규정, 원문 근거와 정책 릴리스 (12개 테이블)

```mermaid
erDiagram
    %% 의약품 카탈로그
    CATALOG_IMPORT ||--o{ CATALOG_ENTRY : imports
    MEDICATION ||--o{ CATALOG_ENTRY : collected_as
    CATALOG_ENTRY ||--o{ CATALOG_ENTRY_INGREDIENT : contains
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
    JP_REFERENCE_SET o|--o{ POLICY_RELEASE : pins_reference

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
        enum medication_class "PRESCRIPTION|OTC NULL"
        varchar_191 narcotic_kind "NULL"
        date permit_date "NULL"
        date cancel_date "NULL"
        varchar_32 dosage_form_class "NULL · ADR-0014"
        boolean external_24_candidate "NULL"
        decimal unit_total_amount "DECIMAL(20,8) NULL"
        varchar_16 unit_total_unit "NULL"
        decimal max_daily_units "DECIMAL(20,8) NULL"
        varchar_64 max_daily_method "NULL"
    }
    CATALOG_ENTRY_INGREDIENT {
        char_36 id PK
        char_36 catalog_entry_id FK
        varchar_32 material_code "식약처 M코드"
        varchar_16 total_amount_sequence
        varchar_512 name_kr
        decimal amount_value "DECIMAL(24,8) NULL"
        varchar_32 unit "NULL"
        varchar_512 base_name_en "NULL"
        varchar_64 salt_suffix_en "NULL"
        varchar_32 name_en_method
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
        decimal unit_total_amount "DECIMAL(20,8) NULL"
        varchar_16 unit_total_unit "NULL"
        json destination_classes "NULL"
        json ingredients_json "WHO INN 성분·함량·saltForm 배열"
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
        json evidence_json "인용 근거·quote·grade 배열"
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
        json classification_json "NULL · 국가→성분 분류 목록"
        char_36 jp_reference_set_id FK "NULL · 일본 참조/설계 묶음"
        json ingredient_link_json "NULL · M코드→규제 물질 연결표"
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

| 개체                                                        | 식별자와 주요 데이터                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CatalogImport` · `CatalogEntry` · `CatalogEntryIngredient` | 수집 ID, 원본 위치·해시, 수집일, 제공 기관. 품목 행(`CatalogEntry`)에는 식약처 원본 필드와 파생값(정규화 전문/일반 구분, 마약류 구분, 허가/취소일, 단위 총량, 제형 분류 `dosage_form_class`, 외용제 후보 여부, 성인 1일 최대량, 각 파생 방법; ADR-0014)을 두고, `CatalogEntryIngredient`에 원료코드(M코드)·함량·영문 기본명·염 형태(`salt_suffix_en`) 행을 보관한다 |
| `Medication` · `MedicationVersion`                          | 품목기준코드(`item_code`)와 API UUID(`medicationId`) 앵커. 검토 품목 버전은 내용 해시, 대조한 `CatalogEntry`, 상품명·업체명·제형·효능 분류·이미지 URL, 전문/일반 구분, 1일 최대 복용량, 제제 1단위 총중량(`unit_total_amount`·`unit_total_unit`), 나라별 목적지 분류(`destination_classes`), 불변 WHO INN 성분·함량·염 형태(`ingredients_json`)를 보관한다          |
| `RegulationVersion`                                         | 규정 버전 ID, 논리 규정 ID(`regulation_id`), 내용 해시, 국가·반입/반출 방향, 시행 시작/종료일, 적용 대상 유형, 대상 전문/일반 구분·목적지 분류, 성분군 표시명, 대상 WHO INN 성분 배열(`target_ingredients_json`), 규칙 종류·파라미터, 다음 행동(`next_actions`), 원문 인용·등급·번역·검증 결과를 포함한 근거 목록(`evidence_json`, #450)                            |
| `SourceDocument` · `SourceSnapshot`                         | 공식 문서 ID·기관·URL, 수집 시각·원문 위치·SHA-256 해시. `RegulationVersion.evidence_json`의 `{ sourceId, sourceSnapshotId, locator, quote?, ... }`와 유지보수 `snapshots_json`이 이를 참조한다                                                                                                                                                                     |
| `PolicyRelease` · `ReleaseMedication` · `ReleaseRegulation` | 릴리스 ID, 머지 커밋 SHA(고유), 검토 기준일, 생성 경로(`INITIAL_SEED`·`CHANGE_PROPOSAL`), 원본 수정안 버전(고유, 선택), 커버리지(`coverage_json`), 성분 분류(`classification_json`), 성분 연결표(`ingredient_link_json`, ADR-0015), 일본 참조/설계 묶음 ID(`jp_reference_set_id`, ADR-0016·0017), 선택된 품목·규정 버전 연결                                        |
| `ServiceEnvironment`                                        | 환경 ID, 활성 릴리스 ID, 전환 세대 번호. 최초 활성화 전에는 활성 ID가 비어 있고 세대 번호는 0이다                                                                                                                                                                                                                                                                   |

### 무결성 및 릴리스 제약

- **검토 품목과 원본의 일치:** `MedicationVersion(medication_id, catalog_entry_id)`가 `CatalogEntry(medication_id, id)`의 고유 키를 참조하는 복합 외래 키를 둔다.
- **품목당 단일 버전 고정:** `ReleaseMedication`은 `(policy_release_id, medication_id)`를 기본 키로 두어 한 릴리스에서 품목당 한 버전만 선택한다. `(medication_id, medication_version_id)`는 `MedicationVersion(medication_id, id)`를 참조하는 복합 외래 키로 다른 품목의 버전 연결을 원천 차단한다.
- **릴리스 생성 경로 제약:** `policy_release_origin_matches_creation_path` CHECK 제약으로 `INITIAL_SEED`일 때 `origin_change_proposal_version_id IS NULL`, `CHANGE_PROPOSAL`일 때 `IS NOT NULL`을 DB 수준에서 강제한다.
- **시간대별 규정 개정본:** 같은 논리 규정 ID의 시간대별 개정본은 한 릴리스에 함께 넣을 수 있으며, 적용 기간이 겹치는 버전은 발행 검증에서 걸러낸다.
- **불변성과 판정 기준:** 발행한 `PolicyRelease`와 연결된 `MedicationVersion`·`RegulationVersion`·`JpReferenceSet` 및 내장 JSON 스냅샷은 불변으로 다룬다. 판정은 릴리스가 아니라 현재 정책(`current_*`)을 읽는다(ADR-0018). 판정 세션·조회 기록·실행 추적의 `policy_release_id`는 상태 해시를 담으며 외래 키가 없다.
- **함량 합산 및 `UNKNOWN` 처리:**
  - 적용한 성분과 함량·단위·염 형태는 `MedicationVersion.ingredients_json`에서 읽고, 기준 수량은 양수로 검증한다.
  - 동일 WHO INN 성분 중 정책이 요구하는 형태·단위로 검증된 환산이 가능한 양을 합산한다. 자료가 모자라면 확정 총량과 확인된 소계를 구분하고, 근거가 확인되지 않은 기준은 이유와 함께 `UNKNOWN`으로 처리한다. 정책 저장소 조회 장애는 HTTP `503`으로 처리한다.

### Git 원본에서 적재

규정, 원문 근거, 검토 품목, 성분 분류, 성분 연결표, 일본 참조/설계 데이터의 정본은 Git `data/policies/`다. [ADR-0005](../adr/0005-web-policy-release-and-recovery.md)의 반영 작업이 머지 커밋의 JSON을 한 트랜잭션으로 적재하고, 그 커밋에 대응하는 `PolicyRelease` 하나를 만든다. 롤백은 이전 릴리스를 다시 활성화한다([ADR-0006](../adr/0006-git-policy-source-and-release-loading.md)).

- **버전 행 대응(멱등 적재):** 규정, 검토 품목, `JpReferenceSet`은 정규화한 내용의 SHA-256이 직전 버전과 같으면 기존 행·묶음을 재사용한다.
- **식약처 원본과 검토 버전 분리:** `CatalogEntry`·`CatalogEntryIngredient`는 검색 후보와 대조·비교 자료로만 쓴다(약 42,677 품목 파생값은 `db:import:mfds`로 MySQL에만 적재, Git 비추적, ADR-0014). 검토 품목 데이터에 없는 품목은 정책 근거 부족으로 `UNKNOWN`과 이유를 반환한다.
- **규정 적용 대상 및 성분군 전개:** `RegulationVersion.target_type`은 `ALL`, `MEDICATION_CLASS`, `INGREDIENTS`, `DESTINATION_CLASS` 중 하나다. `INGREDIENTS`일 때 Git JSON의 성분군을 WHO INN 문자열 배열로 펼쳐 `target_ingredients_json`에 저장하고, 표시용 이름을 `ingredient_group_name`에 남긴다.

---

## 2. 조회 이력, 세션과 판정 디버깅 (4개 테이블)

```mermaid
erDiagram

    ASSESSMENT_HISTORY {
        char_36 id PK
        varchar_128 session_id
        varchar_64 policy_release_id "정책 상태 해시"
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
        varchar_64 policy_release_id "정책 상태 해시"
        json issued_question_ids
        json last_input
        datetime created_at
        datetime expires_at
    }
    DEBUG_TRACE {
        varchar_64 trace_id PK
        varchar_64 policy_release_id "정책 상태 해시"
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
| `JudgementSession`  | 판정 세션 ID(UUID), 첫 판정의 정책 상태 해시(`policy_release_id`), 발급한 추가 질문 ID 목록(`issued_question_ids`), 마지막 판정 입력(`last_input`), 생성·만료 시각(24시간, ADR-0010). 브라우저 세션(`AssessmentSession`)과 별개다                                                           |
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

| 개체                    | 주요 데이터                                                                                                                                                                                                                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MaintenanceRun`        | 실행 ID(AI `run_id`), 기준 릴리스 ID, 상태·결과, `input_kind`·`target`·`approvable`·`error_code`·`error_message`, 수정안 없는 실행의 보고서(`report_text`), 출처 점검 내역 원문(`source_checks_json`), 단계 이벤트 배열(`events_json`), 비교 스냅샷 목록(`snapshots_json`), 재검증 대상 수정안 ID(`revalidates_proposal_id`) |
| `ChangeProposalVersion` | 실행 ID와 수정안 버전 순번(`(maintenance_run_id, version)` 고유), 검증 기준 커밋, `proposal.json` 전체(`proposal_json`), diff 본문(`patch_text`)과 SHA-256, 변경 보고서 본문(`report_text`)과 SHA-256, 승인 가능 여부(`approvable`), 검증 시도 목록(`validations_json`)                                                      |

### 상태 전이와 안전 장치

- **단일 진행 실행 직렬화:** 새 실행 시작 시 InnoDB 트랜잭션 안에서 `SELECT ... FOR UPDATE`로 잠그고 `status IN ('QUEUED', 'RUNNING')` 행이 없는지 확인해 동시 실행을 차단한다.
- **실행 상태 및 이벤트 동기화(#387):** AI 상태 알림은 신호일 뿐이며, BE는 AI `GET /runs/{id}`를 다시 읽어 상태·결과·메타데이터와 단계 이벤트(`events_json`, `seq` 기준 멱등 병합)를 저장한다. `input_kind`·`target`은 계약 허용 값을 `CHECK` 제약으로 검증한다.
- **수정안·출처 점검·스냅샷 저장(#388):** 실행이 `DONE`이면 `/report`·`/source-checks`를, 결과가 `VALIDATED`·`FAILED`이면 `/proposal`·`/diff`와 미보유 원문 스냅샷(`/snapshots/{sha256}`)까지 회수해 SHA-256과 계약을 검증한 뒤 한 트랜잭션으로 저장한다.
- **승인 가능의 원천(#388):** 수정안 단위의 원천은 `ChangeProposalVersion.approvable`이며 AI `proposal.json`이 준 값만 담는다(BE가 참으로 바꾸지 않는다).

---

## 4. 일본 참조 데이터 묶음 (16개 테이블, ADR-0016)

정본은 `data/policies/jp-reference/*.json`이며, 정책 버전마다 하나의 불변 묶음(`JpReferenceSet`, 내용 SHA-256으로 멱등 재사용)을 가리킨다. 모든 하위 테이블의 기본 키·외래 키 앞에 `reference_set_id`가 붙어 묶음 안에서만 서로 참조하며, 정책 버전을 롤백하면 해당 시점의 참조 데이터가 그대로 복원된다.

```mermaid
erDiagram
    POLICY_RELEASE }o--|| JP_REFERENCE_SET : pins
    JP_REFERENCE_SET ||--o{ JP_SOURCE : contains
    JP_REFERENCE_SET ||--o{ JP_LEGAL_BASIS : contains
    JP_REFERENCE_SET ||--o{ JP_LIST : contains
    JP_REFERENCE_SET ||--o{ JP_SUBSTANCE : contains
    JP_SOURCE ||--o{ JP_SOURCE_FILE : files
    JP_SOURCE ||--o{ JP_LEGAL_BASIS : cites
    JP_LIST ||--o{ JP_SUBSTANCE : lists
    JP_SUBSTANCE ||--o{ JP_SUBSTANCE_NAME : names
    JP_SUBSTANCE ||--o{ JP_SUBSTANCE_CATEGORY : classifies
    JP_SUBSTANCE ||--o{ JP_SUBSTANCE_USE : medical_uses
    JP_SUBSTANCE ||--o{ JP_CARRY_LIMIT_LAW : carry_limits
```

| 그룹                   | Prisma 모델 (`@@map`)                                                                                                                                                                 | 역할 및 주요 데이터                                                                                                       |
| :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------ |
| 묶음 앵커 (1)          | `JpReferenceSet` (`jp_reference_set`)                                                                                                                                                 | 참조·설계 묶음 ID, 내용 SHA-256(고유), 생성 시각                                                                          |
| 출처·근거 (3)          | `JpSource` (`jp_source`), `JpSourceFile` (`jp_source_file`), `JpLegalBasis` (`jp_legal_basis`)                                                                                        | 일본 자료 출처 82건, 원본 파일 해시·크기(`BIGINT`) 128건, 원문 인용 검증(`quote_verified = 1`)을 통과한 근거 마스터 332건 |
| 분류·범례 (3)          | `JpControlCategory` (`jp_control_category`), `JpPsychotropicSchedule` (`jp_schedule`), `JpMedicalUseCode` (`jp_medical_use_code`)                                                     | 분류 코드 8종(`N`·`N_DEEMED`·`P`·`S`·`SRM`·`C`·`O`·`DS`), 향정 종별(`P1`~`P3`), 지정약물 의료 용도 범례 12종              |
| 목록·물질 (5)          | `JpList` (`jp_list`), `JpSubstance` (`jp_substance`), `JpSubstanceName` (`jp_substance_name`), `JpSubstanceCategory` (`jp_substance_category`), `JpSubstanceUse` (`jp_substance_use`) | 법령/NCD 목록 15개, 일본 규제 물질 1,207종, 다국어 이름·별칭 2,750건, 물질-분류 연결 1,208건, 지정약물 의료 용도 422건    |
| 조항·상한·수량무관 (4) | `JpListClause` (`jp_list_clause`), `JpCarryLimitLaw` (`jp_carry_limit_law`), `JpCarryLimitNcd` (`jp_carry_limit_ncd`), `JpNoQuantityItem` (`jp_no_quantity_item`)                     | 포괄 조항 3건, 향정 휴대 상한 법령 82건·NCD 참고 81건, 수량 무관 목록 142건(성분 35·제품 107)                             |

---

## 5. 일본 판정 설계·검수 기록 (23개 테이블, ADR-0017)

`JpReferenceSet`과 같은 묶음으로 적재되지만 **판정 엔진 계층(`policies/`, `services/`, `api/`, `dto/`, `middlewares/`)은 이 테이블을 읽지 않는다**(`be/tests/jp-design.test.ts`가 정적 검사로 경계를 고정한다). AI 패치 하네스(`ai/patcher/logic_plan.py`)와 검수 도구만 정책 JSON 또는 MySQL 조회(`findInterpretationBoundRules`)를 통해 표준 로직 유형별 갈래 분류(`DATA` / `CODE` / `HUMAN`)와 해석 결정 보호에 사용한다.

| 그룹                        | Prisma 모델 (`@@map`)                                                                                                                                                            | 역할 및 주요 데이터                                                                                                            |
| :-------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------- |
| 평가·결과 체계 (4)          | `JpEvaluationStage` (`jp_evaluation_stage`), `JpVerdict` (`jp_verdict`), `JpVerdictPrecedence` (`jp_verdict_precedence`), `JpVerdictEngineMapping` (`jp_verdict_engine_mapping`) | 평가 단계 3개(`classify`·`verdict`·`combine`), 결과값 7개, 결합 우선순위 6개, 결과값 ➔ 엔진 판정 상태·필요 절차 매핑(D20)      |
| 표준 로직·결정 (2)          | `JpLogicType` (`jp_logic_type`), `JpDecision` (`jp_decision`)                                                                                                                    | 표준 로직 유형 14개(`engine_plan` 포함), 판정 설계 결정 D1~D29(`is_interpretation = 1`인 결정에 묶인 규칙은 AI 자동 패치 금지) |
| 초안 규칙 보존 (8)          | `JpDraftLogicType`, `JpDraftLogicTypeBasis`, `JpDraftLogicTypeMap`, `JpDraftRule`, `JpDraftRuleBasis`, `JpDraftRuleException`, `JpDraftDecisionRule`, `JpDraftParameterOverride` | 초안 규칙 71개와 근거·예외·로직 유형·결정 연결·파라미터 덮어쓰기 기록(판정에 미사용, 추적용 보존)                              |
| 확정 규칙·검수 이력 (5)     | `JpCuratedRule`, `JpCuratedRuleDecision`, `JpCuratedRuleMerge`, `JpCuratedDropped`, `JpCuratedOpenItem`                                                                          | 확정 규칙 38개 머리글과 결정 연결 76건, 초안 흡수 26건·삭제 9건 추적(초안 71개 전수 일치 검증), 미결 9건(D29)                  |
| 미결·요구사항·출처·후보 (4) | `JpOpenQuestion`, `JpDataRequirement`, `JpTableProvenance`, `JpChemblCandidate`                                                                                                  | 미결 질문 38건, 품목 데이터 요구사항 42건, 테이블 출처·검증 기록 55건, ChEMBL 37 미검증(`verified = false`) INN 후보 1,794건   |

---

## 6. 스키마 변천 요약 및 현재 구현 현황

- **스키마 변천:**
  - `20261209100000_simplify_schema`: 초기 34개 테이블(별도 디버깅 DB 포함)에서 불변 하위 목록 JSON 통합, 디버깅 DB 통합, 미구현 API 선행 테이블 제거를 통해 핵심 운영 **17개 테이블**로 단순화.
  - `20261209500000` ~ `20261209950000`: 식약처 카탈로그 파생값·`CatalogEntryIngredient`(+1, ADR-0014), `MedicationVersion` 단위 총중량 및 `PolicyRelease` 성분 분류·연결표(ADR-0015), 일본 참조 데이터 묶음(+16, ADR-0016), 일본 판정 설계·검수 기록(+23, ADR-0017)을 추가해 현재 단일 MySQL **57개 테이블** 완성.
- **구현 완료:**
  - 단일 MySQL Prisma 스키마(`be/prisma/schema.prisma`, 57개 테이블) 및 전체 마이그레이션.
  - 식약처 카탈로그 전수 파생값 적재(`db:import:mfds`), 정책 릴리스·성분 분류·성분 연결표·일본 참조/설계 묶음 적재(`db:load:policies`) 및 결정론적 판정.
  - 익명 브라우저 세션(`AssessmentSession`), 조회 기록(`AssessmentHistory`), 24시간 만료 판정 세션(`JudgementSession`), 비동기 실행 추적(`DebugTrace`).
  - AI 유지보수 실행 상태·이벤트·출처 점검 내역(`source_checks_json`)·수정안·검증 시도·원문 스냅샷 동기화(`POST /internal/maintenance-runs/notifications`) 및 시연용 읽기 전용 유지보수 조회(`GET /api/maintenance-runs*`).
- **미구현 (후속 확장 범위):**
  - 카카오 로그인 기반 사용자 계정 및 익명 브라우저 세션 조회 기록 이관(`/api/auth/*`).
  - 관리자 권한 확인과 열람 감사를 거치는 유지보수 실행 시작·수정안 승인/반려·배포 실행 HTTP 경로(`be/src/review/`).

- 데모 관점의 초기 적용 범위 기록: [데모 적용 범위](../archive/architecture/backend-demo-erd.md)
