# 약과 데모의 ERD 적용 범위

[약과 전체 백엔드 ERD](./backend-erd.md)의 카탈로그와 정책 릴리스 모델을 일본 입국 데모에 적용한다. 데모에서는 한 환경에 정책 릴리스 한 개를 활성화한다. [데모 범위 #11](https://github.com/WooDDANG/yakgwa/issues/11)

| 전체 ERD 영역    | 첫 배포에서 구현하는 개체와 관계                                                                                                 |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 의약품 카탈로그  | `CatalogImport`, `CatalogEntry`, `Medication`, `MedicationVersion`, `Ingredient`, `MedicationIngredient`                         |
| 공식 근거와 규정 | `SourceDocument`, `SourceSnapshot`, `CountryRegulation`, `RegulationVersion`, `RegulationTargetIngredient`, `RegulationEvidence` |
| 판정 버전        | `PolicyRelease`, `ReleaseMedication`, `ReleaseRegulation`, `ServiceEnvironment`                                                  |

다운로드한 원본은 `CatalogEntry`로 적재한다. 그중 정제·캡슐 5~8개를 검토해 Git `data/policies/`에 검토 품목 데이터로 두고, 일본 반입 기준과 공식 근거를 연결한다. 릴리스는 이 JSON을 적재해 만든다. [ADR-0006](../adr/0006-git-policy-source-and-release-loading.md) 릴리스에 속한 품목 버전만 데모 검색에 표시한다. 판정 요청에 들어온 약 목록과 추가 답변은 요청 단위로 처리하고 결과를 응답한다.

데모 규정은 적용 대상 유형 `ALL`, `MEDICATION_CLASS`, `INGREDIENTS`를 사용한다. 슈도에페드린 함유 비율처럼 함유 비율을 기준으로 하는 규정은 일본 후생노동성 원문에서 비율의 기준을 확인하기 전까지 데모 릴리스에 넣지 않는다.

Prisma 마이그레이션과 초기 데이터 적재를 검증한다. 같은 이름의 품목은 품목기준코드로 구분하고, 같은 성분이 포함된 두 품목은 각 함량과 수량을 사용해 합산한다. 함량 누락이나 `모름`으로 답한 기준은 부분 보류한다. 검색과 판정이 시작 시 지정한 같은 릴리스를 사용하는지 실제 MySQL을 연결한 HTTP 테스트로 확인한다. [백엔드 구현 계획서](./backend-demo-implementation-plan.md)
