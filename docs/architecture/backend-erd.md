# 약과 전체 백엔드 ERD

약과의 의약품 카탈로그, 판정 정책, 사용자 이력, 내부 디버깅, AI 유지보수·배포를 연결하는 논리 모델이다. 식약처 수집 원본은 `CatalogEntry`에 두고, 판정에 쓰는 품목·규정 버전은 Git `data/policies/`의 검토된 JSON에서 적재해 `PolicyRelease`에 고정한다. 애플리케이션 MySQL에 제품·정책·사용자·운영 상태를 두고, 디버깅 기록은 별도 DB에 둔다. [BE 구조 #9](https://github.com/WooDDANG/yakgwa/issues/9) · [유지보수 #8](https://github.com/WooDDANG/yakgwa/issues/8) · [ADR-0006](../adr/0006-git-policy-source-and-release-loading.md)

## 카탈로그와 정책 릴리스

```mermaid
erDiagram
    CATALOG_IMPORT ||--o{ CATALOG_ENTRY : imports
    MEDICATION ||--o{ CATALOG_ENTRY : collected_as
    MEDICATION ||--o{ MEDICATION_VERSION : versions
    CATALOG_ENTRY ||--o{ MEDICATION_VERSION : reviewed_from
    MEDICATION_VERSION ||--|{ MEDICATION_INGREDIENT : contains
    INGREDIENT ||--o{ MEDICATION_INGREDIENT : identifies
    COUNTRY_REGULATION ||--o{ REGULATION_VERSION : versions
    REGULATION_VERSION ||--o{ REGULATION_TARGET_INGREDIENT : targets
    INGREDIENT ||--o{ REGULATION_TARGET_INGREDIENT : targeted
    SOURCE_DOCUMENT ||--o{ SOURCE_SNAPSHOT : captures
    REGULATION_VERSION ||--|{ REGULATION_EVIDENCE : cites
    SOURCE_SNAPSHOT ||--o{ REGULATION_EVIDENCE : supports
    POLICY_RELEASE ||--o{ RELEASE_MEDICATION : pins
    MEDICATION ||--o{ RELEASE_MEDICATION : identifies
    MEDICATION_VERSION ||--o{ RELEASE_MEDICATION : selected
    POLICY_RELEASE ||--o{ RELEASE_REGULATION : pins
    REGULATION_VERSION ||--o{ RELEASE_REGULATION : selected
    POLICY_RELEASE o|--o{ SERVICE_ENVIRONMENT : active_for
```

| 개체                                                        | 식별자와 주요 데이터                                                                                                                                |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CatalogImport` · `CatalogEntry`                            | 수집 ID, 원본 위치·해시, 수집일, 제공 기관. 수집 행마다 품목기준코드, 원본 상품명·업체명·제형, 허가 용법·용량과 성분명 원문                         |
| `Medication` · `MedicationVersion`                          | 품목기준코드 고유, 검토 품목 버전 ID, 내용 해시, 대조한 `CatalogEntry`, 상품명·업체명·제형, 전문/일반 구분(필수), 1일 최대 복용량 수량·단위(선택)   |
| `Ingredient` · `MedicationIngredient`                       | 표준 성분 ID와 WHO INN, 품목 버전과 성분 연결, 함량 값·단위와 기준 수량·단위, 함유 비율 %(선택)                                                     |
| `CountryRegulation` · `RegulationVersion`                   | 규정 ID, 개정 버전 ID, 내용 해시, 국가·반입/반출 방향, 시행 시작일·종료일, 적용 대상 유형, 대상 전문/일반 구분, 성분군 표시명, 규칙 종류와 파라미터 |
| `RegulationTargetIngredient`                                | 규정 버전과 대상 성분 연결. 적용 대상 유형이 `INGREDIENTS`인 규정 버전만 가진다.                                                                    |
| `SourceDocument` · `SourceSnapshot` · `RegulationEvidence`  | 공식 문서 ID·기관·URL, 수집 시각·원문 위치·해시, 규정 버전별 조항·표·페이지 위치                                                                    |
| `PolicyRelease` · `ReleaseMedication` · `ReleaseRegulation` | 릴리스 ID, 머지 커밋 SHA(고유), 검토 기준일, 생성 경로, 원본 수정안 버전(고유, 선택), 선택된 품목·규정 버전                                         |
| `ServiceEnvironment`                                        | 환경 ID, 활성 릴리스 ID, 전환 세대 번호. 최초 활성화 전에는 활성 ID가 비어 있고 세대 번호는 0이다.                                                  |

`ReleaseMedication`은 `policy_release_id`, `medication_id`, `medication_version_id`를 보관한다. `(policy_release_id, medication_id)`에 `UNIQUE` 제약을 걸어 한 릴리스에서 품목당 한 버전만 선택한다. `(medication_id, medication_version_id)`는 `MedicationVersion`의 같은 조합을 참조하는 복합 외래 키다. `MedicationVersion`에는 참조 대상 조합의 `UNIQUE` 제약을 두어 다른 품목의 버전을 연결할 수 없도록 한다.

같은 규정의 시간대별 개정본은 한 릴리스에 함께 넣을 수 있으며, 같은 규정 ID에서 적용 기간이 겹치는 버전은 발행 검증에서 걸러낸다. 근거가 충분한 범위는 정책이 명시한다. 조회 결과가 비어 있으면 해당 기준은 `UNKNOWN`으로 처리한다.

### Git 원본에서 적재

규정, 원문 근거, 검토 품목 데이터의 정본은 Git `data/policies/`의 `regulations/`, `medications/`, `sources/`다. [ADR-0005](../adr/0005-web-policy-release-and-recovery.md)의 반영 작업이 머지 커밋의 JSON을 한 트랜잭션으로 적재하고, 그 커밋에 대응하는 `PolicyRelease` 하나를 만든다. 롤백은 이전 릴리스를 다시 활성화한다. [ADR-0006](../adr/0006-git-policy-source-and-release-loading.md)

- **버전 행 대응:** 규정과 검토 품목 항목은 안정 ID를 가진다. 적재할 때 정규화한 내용의 해시가 직전 버전과 다르면 새 `RegulationVersion` 또는 `MedicationVersion`을 만들고, 같으면 기존 행을 릴리스에 다시 연결한다. 같은 커밋을 다시 적재해도 행이 늘지 않는다.
- **식약처 원본과 검토 버전:** `CatalogEntry`는 검색 후보와 검토 자료로만 쓴다. `MedicationVersion`은 검토할 때 대조한 `CatalogEntry`를 기록하며, 두 값이 다르면 검토 버전이 판정 기준이다. 검토 품목 데이터에 없는 품목은 판정하지 않는다.
- **규정 적용 대상:** `RegulationVersion`의 적용 대상 유형은 `ALL`, `MEDICATION_CLASS`, `INGREDIENTS` 중 하나다. `MEDICATION_CLASS`는 대상 전문/일반 구분을 가지고, `INGREDIENTS`는 `RegulationTargetIngredient`에 한 개 이상의 성분을 가진다. 다른 유형은 대상 성분 행을 가지지 않는다. 이 일관성은 적재할 때 스키마 검증으로 확인한다.
- **성분군:** 향정신성의약품·마약류·각성제 원료 같은 성분군은 Git JSON의 재사용 정의다. 적재할 때 성분 목록으로 펼쳐 `RegulationTargetIngredient`에 넣고, 표시용 이름만 규정 버전에 남긴다. 성분군의 구성원이 바뀌면 그 성분군을 쓰는 규정의 내용 해시가 바뀌어 새 규정 버전이 된다.
- **원문 스냅샷:** HTML·PDF 원문은 Git 밖 파일 저장소에 둔다. Git의 근거 항목과 `SourceSnapshot`은 원문의 해시로 연결된다.

품목 버전과 규정 버전, 스냅샷은 발행 후 불변으로 다룬다. 적용한 함량과 단위는 품목 버전에서 읽고, 기준 수량은 양수로 검증한다. 함량 자료가 모자라면 확인된 소계와 미확인 기여분을 구분한다. 동일한 약 목록의 성분량은 WHO INN과 확인된 단위 환산 근거로 합산한다. 며칠분 기준에서 1일 최대 복용량이 필요한데 값이 없으면 해당 기준만 `UNKNOWN`이다. 함유 비율 기준도 비율 값이 없으면 같은 방식으로 보류한다. 판정은 실행본이 고정한 `PolicyRelease`의 품목·규정 버전만 읽는다.

## 사용자 이력과 운영자 열람

```mermaid
erDiagram
    USER_ACCOUNT ||--o{ LOGIN_IDENTITY : links
    USER_ACCOUNT ||--o{ ASSESSMENT_HISTORY : owns
    USER_ACCOUNT ||--o{ ACCESS_GRANT : holds
    USER_ACCOUNT ||--o{ HISTORY_ACCESS_AUDIT : performs
    POLICY_RELEASE ||--o{ ASSESSMENT_HISTORY : evaluates
    ASSESSMENT_HISTORY o|--o{ HISTORY_ACCESS_AUDIT : inspected
```

| 개체                                 | 식별자와 주요 데이터                                                                           |
| ------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `UserAccount` · `LoginIdentity`      | 약과 사용자 ID, 로그인 제공자와 제공자 식별자 조합의 고유 키. 카카오 연동을 첫 제공자로 둔다.  |
| `AssessmentHistory`                  | 이력 ID, 사용자 ID, 릴리스 ID, 요청 추적 ID, 실행·삭제 시각, 당시 표준 입력과 결과·근거 스냅샷 |
| `AccessGrant` · `HistoryAccessAudit` | 사용자별 권한, 목록·상세 열람의 수행자, 대상 이력 또는 검색 조건, 열람 시각                    |

판정마다 이력 행 하나를 추가한다. 스냅샷에는 선택 품목과 수량, 판정에 사용한 추가 답변, 결과와 원문 근거를 남겨 이후 정책 변경과 무관하게 당시 결과를 표시한다. 삭제는 `deleted_at`의 기록으로 처리한다. 사용자 조회는 본인 이력 중 삭제되지 않은 행으로 제한하고, 디버깅 권한은 삭제된 건을 포함한 전체 이력을 조회할 수 있다. 전체 조회와 상세 열람을 감사 로그에 남긴다. 보관 기간과 물리 삭제 시점은 실제 서비스 공개 전 운영 정책에서 정한다.

운영진은 하나의 `AccessGrant`로 삭제된 건을 포함한 전체 판정 이력의 목록·상세 열람과 `ReviewDecision`의 수정안 승인·반려 권한을 함께 부여받는다. 이력 열람은 `HistoryAccessAudit`에 남기고 수정안 결정은 `ReviewDecision`에 검토자와 시각을 기록한다.

이력 목록·상세와 수정안 승인·반려 API는 각각 현재 운영진 권한을 확인한다. 감사 로그에는 수행자와 대상 ID, 시각, 필요한 조회 조건만 남긴다. 소지 의약품 목록과 처방·복용 답변의 원문은 판정 이력에서 관리한다.

### 디버깅 DB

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

두 DB는 요청 추적 ID로 연결한다. 디버깅 DB의 릴리스 ID는 추적용 값이며 애플리케이션 DB에 대한 외래 키를 설정하지 않는다. 운영 화면에서 실제 약 목록과 처방·복용 답변이 필요하면 디버깅 권한을 확인한 뒤 애플리케이션 DB의 판정 이력을 읽는다. 디버깅 DB는 실행 정보 위주로 저장하며 별도 보관 기간을 적용한다.

판정 이력의 저장은 애플리케이션 DB 트랜잭션에서 완료한다. 디버깅 기록은 별도 경로에서 저장하고, 기록 지연이나 실패는 운영 지표에 남긴다. 디버깅 DB 장애 중에도 사용자 판정 응답과 이력 저장은 정상 처리할 수 있어야 한다.

## AI 유지보수와 배포

```mermaid
erDiagram
    POLICY_RELEASE ||--o{ MAINTENANCE_RUN : baseline
    MAINTENANCE_RUN ||--o{ RUN_SNAPSHOT : observes
    SOURCE_SNAPSHOT ||--o{ RUN_SNAPSHOT : input
    MAINTENANCE_RUN ||--o{ CHANGE_PROPOSAL_VERSION : proposes
    CHANGE_PROPOSAL_VERSION ||--o{ VALIDATION_ATTEMPT : validates
    CHANGE_PROPOSAL_VERSION ||--o| REVIEW_DECISION : reviewed
    CHANGE_PROPOSAL_VERSION o|--o{ POLICY_RELEASE : originates
    USER_ACCOUNT ||--o{ REVIEW_DECISION : decides
    REVIEW_DECISION ||--o{ DEPLOYMENT_ATTEMPT : authorizes
    SERVICE_ENVIRONMENT ||--o{ DEPLOYMENT_ATTEMPT : deploys
    POLICY_RELEASE ||--o{ DEPLOYMENT_ATTEMPT : targets
    POLICY_RELEASE o|--o{ DEPLOYMENT_ATTEMPT : previously_active
```

| 개체                             | 주요 데이터                                                                                                                            |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `MaintenanceRun` · `RunSnapshot` | 실행 ID·상태·기준 릴리스, 실행에서 비교한 스냅샷과 그 역할(`PREVIOUS` 또는 `CURRENT`)                                                  |
| `ChangeProposalVersion`          | 실행 ID와 수정안 버전, 검증 기준 커밋, 패치 위치·해시, 변경 보고서 위치                                                                |
| `ValidationAttempt`              | 수정안 버전, 검증 종류, 시작·종료 시각, 통과 여부, 결과 파일 위치·해시                                                                 |
| `ReviewDecision`                 | 검토한 수정안 버전(고유), 승인 또는 반려, 검토자, 결정 일시와 사유                                                                     |
| `DeploymentAttempt`              | 승인 기록, 대상 환경, 대상 릴리스와 전환 직전 릴리스, 시작 시점 세대와 적용 세대, PR 번호와 머지 커밋, 적용 상태, 실패 사유, 복구 결과 |

`RunSnapshot`은 `(maintenance_run_id, source_document_id, role)`에 `UNIQUE` 제약을 둔다. 처음 수집한 문서는 `CURRENT` 스냅샷만 가진다.

수정안을 다시 제출하거나 검증을 재시도하면 각각 새 버전 또는 새 시도를 남긴다. `ReviewDecision`은 `change_proposal_version_id`에 `UNIQUE` 제약을 두어 수정안 버전마다 결정 하나만 남기고, 기록한 결정은 바꾸지 않는다. 결정을 번복하려면 수정안의 새 버전을 제출해 다시 검토받는다. 승인 기록은 검증된 수정안 버전에 연결한다.

`PolicyRelease`는 생성 경로를 명시한다. 수정안으로 만든 릴리스에는 `origin_change_proposal_version_id`가 필수이고, 초기 시드에서만 이 값을 비워 둘 수 있다. 이 컬럼에 `UNIQUE` 제약을 두어 수정안 버전 하나에서 릴리스가 하나만 나오게 한다. 시드 릴리스의 빈 값은 여러 개일 수 있다. 수정안 배포는 결정 상태가 승인이고 승인 기록과 릴리스가 같은 수정안 버전을 참조할 때 시작한다.

배포 시도에는 시작 시점의 활성 릴리스 ID와 전환 세대 번호를 저장한다. 준비된 코드와 데이터의 상태 검사를 통과하면 두 값이 현재 환경 상태와 일치할 때만 활성 릴리스를 원자적으로 전환하고 세대 번호를 증가시킨다. 전환 후 복구도 해당 시도가 적용한 릴리스와 세대가 현재 상태일 때 진행한다. 전환 전 실패는 활성 상태를 보존하고, 상태가 이미 바뀐 작업은 현재 배포를 건드리지 않고 중단 기록을 남긴다. 배포와 복구가 실행본을 교체하는 동안 환경별로 작업을 직렬화한다. 재시도마다 별도 배포 시도를 남긴다. 원문·패치·검증 로그는 파일로 보관하며 DB의 위치와 해시로 추적한다. [ADR-0005](../adr/0005-web-policy-release-and-recovery.md)

식약처 카탈로그 변경을 유지보수 실행의 입력으로 쓰는 방식은 후속 범위다. 현재 `RunSnapshot`은 공식 원문 스냅샷만 참조한다. [식약처 동기화 #7](https://github.com/WooDDANG/yakgwa/issues/7)

## 첫 배포 적용 범위

데모에서는 카탈로그, 성분 매핑, 규정과 원문 근거, 정책 릴리스와 환경 모델을 사용한다. 일본 반입 기준과 검토된 5~8개 품목으로 릴리스 하나를 준비한다. 카카오 로그인과 사용자 이력, 내부 디버깅 DB, 유지보수·배포 모델은 실제 서비스 및 내부 검증 단계에서 구현한다. [데모 적용 범위](./backend-demo-erd.md)
