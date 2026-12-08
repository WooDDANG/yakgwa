# 약과 데모의 ERD 적용 범위

[약과 전체 백엔드 ERD](../../architecture/backend-erd.md)를 일본 입국 데모에 적용한 범위다. 데모에서는 한 환경에 정책 릴리스 한 개를 활성화한다.

> **현행 데모 기준 갱신 안내:** 초기 데모 설계에서는 카탈로그·규정·정책 릴리스만 포함하고 이력 저장과 함유 비율 기준을 제외했으나, 현재 구현에서는 익명 브라우저 세션 조회 기록(`AssessmentSession`·`AssessmentHistory`), 판정 세션(`JudgementSession`), 영역별 coverage(`ReleaseCoverage`), 선택적 디버깅 DB(`DebugTrace`·`DebugEvent`), 목적지 분류(`DESTINATION_CLASS`), 에페드린·슈도에페드린 함유 비율 기준(`concentration_limit`)까지 데모에 반영되었다.

- 참고: [데모 범위 #11](https://github.com/WooDDANG/yakgwa/issues/11) · [ADR-0006](../../adr/0006-git-policy-source-and-release-loading.md) · [ADR-0010](../../adr/0010-judgement-session-pins-policy-version.md) · [백엔드 구현 계획서](./backend-demo-implementation-plan.md)

---

## 1. 데모 적용 ERD

```mermaid
erDiagram
    %% 의약품 카탈로그 및 성분
    CATALOG_IMPORT ||--o{ CATALOG_ENTRY : imports
    MEDICATION ||--o{ CATALOG_ENTRY : collected_as
    MEDICATION ||--o{ MEDICATION_VERSION : versions
    CATALOG_ENTRY ||--o{ MEDICATION_VERSION : reviewed_from
    MEDICATION_VERSION ||--|{ MEDICATION_INGREDIENT : contains
    INGREDIENT ||--o{ MEDICATION_INGREDIENT : identifies

    %% 공식 근거 및 규정
    COUNTRY_REGULATION ||--o{ REGULATION_VERSION : versions
    REGULATION_VERSION ||--o{ REGULATION_TARGET_INGREDIENT : targets
    INGREDIENT ||--o{ REGULATION_TARGET_INGREDIENT : targeted
    SOURCE_DOCUMENT ||--o{ SOURCE_SNAPSHOT : captures
    REGULATION_VERSION ||--|{ REGULATION_EVIDENCE : cites
    SOURCE_SNAPSHOT ||--o{ REGULATION_EVIDENCE : supports

    %% 판정 버전 · coverage · 환경 · 세션 및 이력
    POLICY_RELEASE ||--o{ RELEASE_MEDICATION : pins
    MEDICATION ||--o{ RELEASE_MEDICATION : identifies
    MEDICATION_VERSION ||--o{ RELEASE_MEDICATION : selected
    POLICY_RELEASE ||--o{ RELEASE_REGULATION : pins
    REGULATION_VERSION ||--o{ RELEASE_REGULATION : selected
    POLICY_RELEASE ||--o{ RELEASE_COVERAGE : declares
    POLICY_RELEASE o|--o{ SERVICE_ENVIRONMENT : active_for
    POLICY_RELEASE ||--o{ JUDGEMENT_SESSION : pins
    POLICY_RELEASE ||--o{ ASSESSMENT_HISTORY : evaluates
```

| 전체 ERD 영역       | 현재 데모에서 사용하는 개체                                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 의약품 카탈로그     | `CatalogImport`, `CatalogEntry`, `Medication`, `MedicationVersion`, `Ingredient`, `MedicationIngredient`                         |
| 공식 근거와 규정    | `SourceDocument`, `SourceSnapshot`, `CountryRegulation`, `RegulationVersion`, `RegulationTargetIngredient`, `RegulationEvidence` |
| 판정 버전·coverage  | `PolicyRelease`, `ReleaseMedication`, `ReleaseRegulation`, `ReleaseCoverage`, `ServiceEnvironment`                               |
| 익명 이력·판정 세션 | `AssessmentSession`, `AssessmentHistory`, `JudgementSession` (및 별도 디버깅 DB의 `DebugTrace`, `DebugEvent`)                    |

> 전체 Prisma 스키마에는 사용자 계정·유지보수·배포 모델도 이미 포함되어 있으며, 시연용 읽기 전용 유지보수 실행 조회(`GET /api/maintenance-runs*`)도 동작한다. 다만 카카오 로그인(`UserAccount`·`LoginIdentity`)과 관리자 인증 기반 승인/배포 HTTP 경로(`be/src/review/`)는 후속 단계에 둔다.

---

## 2. 데이터 적재와 데모 동작 원칙

- **카탈로그 및 검토 품목 적재:** 다운로드한 식약처 원본 파일은 보관한다. 검토한 정제·캡슐 5~8개의 원본 행만 `CatalogEntry`에 적재하고, 검토 품목 데이터는 Git `data/policies/`에 둔다. 검토 품목에는 전체 ERD에서 정의한 식약처 원본 식별자를 기록하고, 일본 반입 기준과 공식 근거를 연결한다. 데모 릴리스는 이 JSON을 적재해 생성한다. ([ADR-0006](../../adr/0006-git-policy-source-and-release-loading.md))
- **검색, 판정과 이력 저장:** 데모 검색에는 활성 릴리스에 속한 품목 버전만 표시한다. 판정 요청은 익명 브라우저 세션 쿠키(`yakgwa.sid`, `AssessmentSession`)로 묶어 `AssessmentHistory`에 당시 입력·결과·근거 스냅샷을 저장한다. 추가 질문 재제출은 `JudgementSession`에 정책 버전과 발급 질문 ID를 고정(24시간 만료)해 처리하며, `DEBUG_DATABASE_URL`이 설정된 경우 별도 디버깅 DB(`DebugTrace`·`DebugEvent`)에 실행 추적을 비동기로 남긴다.
- **규정 적용 대상:** 데모 규정은 적용 대상 유형 `ALL`, `MEDICATION_CLASS`, `INGREDIENTS`, `DESTINATION_CLASS`(`PRESCRIPTION_CATEGORY`, `OTHER`, `UNREVIEWED`)를 모두 사용한다.
- **함유 비율 기준 및 근거 부족 처리:** 초기 계획에서는 슈도에페드린 함유 비율 기준을 제외했으나, 일본 각성제 단속법 및 NCD 원문 근거를 확인한 뒤 함유 비율 규칙 핸들러(`be/src/policies/concentration.ts`, `concentration_limit`)와 일본 에페드린·슈도에페드린 10% 기준(`data/policies/regulations/JP/jp-ephedrine-pseudoephedrine.json`)을 데모 정책에 반영했다. 품목의 함유 비율(`percentage`)이나 다른 필수 근거가 확인되지 않으면 해당 기준에 `UNKNOWN`과 이유를 반환하고 확인된 결과는 함께 표시한다.

---

## 3. 검증 항목

- Prisma 마이그레이션과 초기 데이터 적재 정상 동작 확인
- 동일 원본과 Git 커밋을 새 DB에 적재해 같은 원본 행을 참조하는지, 다른 품목의 원본 행을 연결하면 적재가 실패하는지 확인
- 같은 이름의 품목을 품목기준코드로 구분하는지 확인
- 같은 성분이 포함된 두 품목의 함량과 수량을 합산해 판정하는지 확인
- 함유 비율(`concentration_limit`)과 목적지 분류(`DESTINATION_CLASS`, 미검토 시 `UNREVIEWED`)가 정책 원본과 동일하게 판정되는지 확인
- 함량·함유 비율 누락이나 `모름`으로 답한 기준을 부분 보류(`UNKNOWN`)로 처리하고, 확인된 결과는 함께 반환하는지 확인
- 검색과 판정이 시작 시 지정한 동일한 활성 릴리스를 사용하고, 익명 브라우저 세션 조회 기록(`AssessmentHistory`)과 판정 세션(`JudgementSession`)이 정상 동작하는지 실제 MySQL을 연결한 HTTP 테스트로 확인
