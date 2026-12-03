# 약과 데모의 ERD 적용 범위

[약과 전체 백엔드 ERD](./backend-erd.md)의 카탈로그와 정책 릴리스 모델을 일본 입국 데모에 적용한다. 데모에서는 한 환경에 정책 릴리스 한 개를 활성화한다.

- 참고: [데모 범위 #11](https://github.com/WooDDANG/yakgwa/issues/11) · [ADR-0006](../adr/0006-git-policy-source-and-release-loading.md) · [백엔드 구현 계획서](./backend-demo-implementation-plan.md)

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

    %% 판정 버전 및 환경
    POLICY_RELEASE ||--o{ RELEASE_MEDICATION : pins
    MEDICATION ||--o{ RELEASE_MEDICATION : identifies
    MEDICATION_VERSION ||--o{ RELEASE_MEDICATION : selected
    POLICY_RELEASE ||--o{ RELEASE_REGULATION : pins
    REGULATION_VERSION ||--o{ RELEASE_REGULATION : selected
    POLICY_RELEASE o|--o{ SERVICE_ENVIRONMENT : active_for
```

| 전체 ERD 영역    | 첫 배포에서 구현하는 개체                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 의약품 카탈로그  | `CatalogImport`, `CatalogEntry`, `Medication`, `MedicationVersion`, `Ingredient`, `MedicationIngredient`                         |
| 공식 근거와 규정 | `SourceDocument`, `SourceSnapshot`, `CountryRegulation`, `RegulationVersion`, `RegulationTargetIngredient`, `RegulationEvidence` |
| 판정 버전        | `PolicyRelease`, `ReleaseMedication`, `ReleaseRegulation`, `ServiceEnvironment`                                                  |

> 카카오 로그인·사용자 이력, 내부 디버깅 DB, AI 유지보수·배포 모델은 데모 범위에서 제외하고 후속 단계에서 구현한다.

---

## 2. 데이터 적재와 데모 동작 원칙

- **카탈로그 및 검토 품목 적재:** 다운로드한 식약처 원본 파일은 보관한다. 검토한 정제·캡슐 5~8개의 원본 행만 `CatalogEntry`에 적재하고, 검토 품목 데이터는 Git `data/policies/`에 둔다. 검토 품목에는 전체 ERD에서 정의한 식약처 원본 식별자를 기록하고, 일본 반입 기준과 공식 근거를 연결한다. 데모 릴리스는 이 JSON을 적재해 생성한다. ([ADR-0006](../adr/0006-git-policy-source-and-release-loading.md))
- **검색과 판정:** 데모 검색에는 활성 릴리스에 속한 품목 버전만 표시한다. 판정 요청에 들어온 약 목록과 추가 답변은 이력을 저장하지 않고 요청 단위로 처리해 결과를 응답한다.
- **규정 적용 대상:** 데모 규정은 적용 대상 유형 `ALL`, `MEDICATION_CLASS`, `INGREDIENTS`를 사용한다.
- **데모 제외 기준:** 슈도에페드린 함유 비율처럼 함유 비율을 기준으로 하는 규정은 일본 후생노동성 원문에서 비율의 기준을 확인하기 전까지 데모 릴리스에 넣지 않는다. 품목 선정 시 이 기준에 걸릴 수 있는 품목은 제외한다. 선정한 품목이라도 요청에 필요한 다른 기준의 적용 범위나 근거가 확인되지 않으면 해당 기준에 `UNKNOWN`과 이유를 반환하고 확인된 결과를 함께 표시한다.

---

## 3. 검증 항목

- Prisma 마이그레이션과 초기 데이터 적재 정상 동작 확인
- 동일 원본과 Git 커밋을 새 DB에 적재해 같은 원본 행을 참조하는지, 다른 품목의 원본 행을 연결하면 적재가 실패하는지 확인
- 같은 이름의 품목을 품목기준코드로 구분하는지 확인
- 같은 성분이 포함된 두 품목의 함량과 수량을 합산해 판정하는지 확인
- 함량 누락이나 `모름`으로 답한 기준을 부분 보류(`UNKNOWN`)로 처리하는지 확인
- 미확인 비율 기준의 영향을 받을 수 있는 품목이 시드에 없고, 선정 품목의 다른 근거가 누락되면 확인된 결과와 `UNKNOWN`을 함께 반환하는지 확인
- 검색과 판정이 시작 시 지정한 동일한 활성 릴리스를 사용하는지 실제 MySQL을 연결한 HTTP 테스트로 확인
