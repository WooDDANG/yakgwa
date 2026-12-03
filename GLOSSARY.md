# Glossary

Yakgwa 저장소 전반(이슈, 설계 문서, 코드, 테스트)에서 공통으로 사용하는 도메인 용어를 정의한다.

## 서비스 및 도메인 개념

- **약과 (YakGwa):** 한국에서 출발하는 개인 여행자를 대상으로 의약품 성분과 방문 국가별 반출입 규정을 대조해 사전 확인 참고 정보를 제공하는 서비스. 공식 통관 허가를 보장하거나 세관 신고를 대행하지 않는다.
- **의약품 3단 매핑 (`Medication ➔ Ingredient ➔ CountryRegulation`):** 상품명(국내 허가 의약품)을 주성분(WHO INN 기준)으로 분해하고, 각 성분을 목적지 국가별 규정과 대조하는 데이터 구조.
- **WHO INN (International Nonproprietary Name):** 세계보건기구가 지정하는 의약품 성분의 국제일반명. 서로 다른 국내 상품명을 동일한 성분 기준으로 국가별 규정과 매칭하기 위한 표준 키로 사용한다.
- **표준 판단 입력 (`PolicyInput`):** `be/`의 Zod 스키마로 고정된 결정론적 판단 엔진의 입력 계약. 의약품·목적지 국가·수량·처방 여부·체류 기간 등 판단에 필요한 필드를 정의한다.
- **정책 버전 (Policy Version, `PolicyRelease`):** 관리자 승인(HITL)을 거쳐 머지된 커밋 하나와 1:1로 대응하는 릴리스. 그 커밋의 정책 코드(`be/src/policies/`)와 정책 데이터(`data/policies/`)에서 적재한 품목·규정 버전을 고정한다. 모든 사용자 판단 결과에는 적용된 정책 버전, 출처, 확인 일자, 면책 고지를 함께 반환한다.

## 판정 상태 코드 (`DecisionStatus`)

보수적 안전 기준에 따라 내부 판정 상태는 4단계로 구분하며, UI에서는 3색 신호등 체계로 표현한다.

| 내부 상태 코드         | UI 표시                     | 정의                                                                             |
| ---------------------- | --------------------------- | -------------------------------------------------------------------------------- |
| `NO_RESTRICTION_FOUND` | 🟢 확인 범위 내 제한 미발견 | 확인된 공식 기준 범위 내 별도 반입 제한이 발견되지 않음(무조건 통과 보장이 아님) |
| `APPROVAL_REQUIRED`    | 🟡 사전 승인·서류 필요      | 영문 처방전, 의사 소견서 또는 사전 반입 허가 절차 필요                           |
| `PROHIBITED`           | 🔴 반입 금지                | 목적지 국가 법령상 반입 불가 성분 또는 금지 조건에 해당                          |
| `UNKNOWN`              | 🟡/⚪ 판단 보류 (확인 필요) | 근거 부족, 공식 출처 충돌, 또는 지원 범위 밖 조건으로 자동 확정 불가             |

## 아키텍처 및 유지보수 개념

- **결정론적 판단 엔진 (Deterministic Policy Engine):** `be/src/policies/`에 위치한 순수 함수 기반 판단 모듈. 사용자 요청 시 LLM을 호출하지 않고 승인된 정책 데이터와 코드만으로 일관된 결과를 산출한다.
- **Agentic 유지보수 하네스 (Maintenance Harness):** `ai/`의 Python/FastAPI 서비스. 공식 문서 수집·변경 감지, 법령 의미 및 영향 분석, 데이터(JSON) 또는 정책 코드(TS) 패치안 생성, Evaluator-Optimizer 검증 루프를 담당한다. 보안 경계상 운영 MySQL 쓰기 및 무승인 배포 권한을 갖지 않는다.
- **AI 수정 허용 경로 (Allowed Patch Boundary):** 에이전트가 격리 환경에서 수정안을 제안할 수 있는 화이트리스트 경로(`be/src/policies/`, `be/tests/policies/`, `data/policies/`).
- **격리 검증 샌드박스 (Isolated Sandbox):** `be/src/sandbox/`에서 관리하는 `Git Worktree` 기반 격리 작업 공간. 허용 경로 외 변경을 차단하고 타임아웃이 설정된 `Vitest` 테스트를 실행해 구조화된 피드백을 반환한다.
- **독립 정답 평가 테스트 (Independent Evaluation Suite):** `be/tests/evaluation/`에 위치하는 평가용 테스트 스위트. 에이전트의 읽기·수정 접근이 차단되어 있으며, Baseline(규칙 기반·단일 LLM) 대비 Agentic AI의 수정 성공률과 회귀·위험 오판율을 객관적으로 측정한다.
- **HITL 승인 게이트 (Human-in-the-Loop Review Gate):** `be/src/review/`에서 관리자가 에이전트의 변경 보고서(원문 출처, 근거 문장, diff, 격리 테스트 결과)를 검토하고 승인 또는 반려하는 절차.
- **정책 원본 동기화 (Git-to-MySQL Sync):** Git으로 버전 관리되는 `data/policies/` JSON을 단일 진실 원천(SSOT)으로 두고, 반영 작업이 머지 커밋의 JSON을 Prisma 트랜잭션으로 MySQL에 적재해 `PolicyRelease`를 만드는 과정. 내용 해시가 같은 항목은 기존 버전 행을 다시 쓰고, 롤백은 이전 `PolicyRelease`를 다시 활성화한다.
- **검토 품목 데이터 (Reviewed Medication Data):** `data/policies/medications/`에 두는, 사람이 검토한 품목별 판정 기준 데이터. 품목기준코드, WHO INN 매핑, 함량, 함유 비율, 전문/일반 구분, 1일 최대 복용량을 담고 대조한 식약처 원본 행을 기록한다. 식약처 원본(`CatalogEntry`)은 검색과 검토 자료로만 쓰고, 판정은 이 데이터에서 적재한 `MedicationVersion`만 사용한다.
- **규정 적용 대상 (Regulation Target):** 규정 버전이 적용되는 범위. 전체(`ALL`), 전문/일반 구분(`MEDICATION_CLASS`), 지정 성분 목록(`INGREDIENTS`) 중 하나다.
- **성분군 (Ingredient Group):** 향정신성의약품, 마약류, 각성제 원료처럼 여러 규정이 같이 쓰는 성분 묶음. Git JSON에서 재사용할 정의로만 쓰며, 적재할 때 규정 버전의 대상 성분 목록으로 펼친다. 구성원이 바뀌면 그 성분군을 쓰는 규정의 새 버전이 생긴다.
