# 의약품 반출·반입 서비스의 Agentic AI 기반 유지보수 계획서

> 작성 당시의 설계안입니다. 저장소에서 채택한 아키텍처 결정은 [ADR](../adr/)에서 확인할 수 있습니다.

> **프로젝트 핵심**
>
> 외부 규제의 변화에 따라 소프트웨어가 스스로 변경 필요성을 판단하고, 데이터와 비즈니스 로직의 수정안을 생성·검증하는 **Human-in-the-Loop 기반 Agentic AI 유지보수 시스템**이다. 개인 여행자의 의약품 해외 휴대 가능 여부를 안내하는 결정론적 판단 서비스(약과)를 구축하고, 외부 의약품 정보 및 법령 변화에 대응하는 유지보수 업무를 Agentic AI 하네스에 위임한다. 최종 반영 여부는 사람이 결정한다.

## 1. 프로젝트 배경 및 목적

본 계획서는 해외 여행객 의약품 안심 통관 서비스 **약과(YakGwa)**의 전체 아키텍처 중, 가장 핵심적인 운영 난제로 도출된 **국가별 규제 데이터 및 판단 로직의 지속적 유지보수 문제**(선행 [약과 서비스 콘셉트 수립 및 1 Page Proposal](service-proposal.md) 11/19 피드백 반영)를 해결하기 위한 **AI 프로젝트 실행 계획서**다.

국가별 의약품 반출·반입 규정은 성분(WHO INN 기준), 수량, 처방 여부, 체류 기간, 허가 요건, 시행일 등에 따라 달라진다. 서비스 운영 중 새로운 의약품이 출시되거나 규정이 개정되면 기존 데이터와 판단 로직 사이에 불일치가 발생할 수 있다.

기존에는 담당자가 정보 수집, 법령 해석, 영향 분석, 코드 수정 및 테스트를 수행한다. 이러한 반복적인 유지보수 업무를 Agentic AI에 위임하여 운영 생산성과 정합성을 높이고자 한다. 나아가 약과를 단일 적용 사례로 삼되, 핵심 연구 대상인 **Agentic Software Maintenance Harness(Core)**와 **Regulation Maintenance Adapter(Domain Adapter)**, **약과(Application)**의 결합도를 낮춰 세법·보험·사내 규정 등 외부 정책 변화에 영향을 받는 다른 소프트웨어 유지보수로 확장 가능한 구조를 지향한다.

- **비즈니스 목표:** '약과' 서비스의 근거 기반 결정론적 의약품 해외 휴대 판단 엔진 및 규제 최신성 확보
- **AI 적용 목표:** 외부 정보 변화에 대응하는 데이터·정책 코드 유지보수 작업의 Agentic 자동화 (특히 단순 데이터 갱신을 넘어 **알고리즘 코드 유지보수**에 무게를 둠)
- **연구 목표:** 기존 규칙 기반 자동화, 단일 LLM 호출, 고정된 LLM Workflow 대비 Agentic AI의 정확성과 생산성 개선 효과 검증

## 2. 문제 정의 및 연구 가설

### 2.1 문제 정의

외부 환경(법령·공식 규정)의 변화가 내부 소프트웨어의 데이터 또는 비즈니스 로직에 반영되지 않아 발생하는 정합성 문제를 해결한다.

### 2.2 연구 질문

> 비정형 외부 정보의 변화에 대응하는 비즈니스 시스템의 유지보수 과정에서 Agentic AI는 기존 규칙 기반 자동화, 단일 LLM 호출 및 고정된 LLM Workflow 방식보다 유지보수 정확성과 생산성을 향상시킬 수 있는가?

### 2.3 연구 가설

- H1: Agentic AI는 사전에 정의되지 않은 규정 변경에 대해 규칙 기반 자동화(Baseline A)보다 높은 수정 성공률을 보인다.
- H2: 상황에 따라 도구를 자율적으로 선택하고 테스트 피드백을 활용하는 Agentic AI는 단일 LLM 호출(Baseline B) 및 고정된 LLM Workflow(Baseline C)보다 높은 독립 검증 통과율과 낮은 불필요 코드 수정 비율을 보인다.
- H3: Agentic AI를 활용하면 사람의 실제 유지보수 작업 시간을 줄일 수 있다. 단, AI 실행 비용과 검토 시간까지 함께 측정한다.

위 가설은 실험을 통해 검증할 대상이며, AI의 우수성을 사전에 전제하지 않는다.

## 3. AI를 사용하는 이유

| 업무                     | 처리 방식      | 이유                                        |
| ------------------------ | -------------- | ------------------------------------------- |
| 공식 문서 수집           | API·크롤러     | 정해진 정보 수집은 일반 코드로 충분         |
| 문서 변경 감지           | 해시·문서 비교 | 결정론적 비교가 적합                        |
| 변경 의미 해석           | LLM            | 비정형 자연어와 예외 조건 이해              |
| 기존 시스템 영향 분석    | Agent          | 관련 데이터·코드 탐색 및 관계 분석          |
| 수정 방법 선택 및 구현   | Agent          | 변경 유형에 따라 데이터 또는 코드 수정 선택 |
| 테스트 실행              | 테스트 러너    | 결과를 객관적으로 확인                      |
| 실패 원인 분석 및 재시도 | Agent          | 결과에 따라 수정 계획 재수립                |
| 최종 승인                | 사람           | 법령 해석 및 운영 반영의 책임 유지          |

> **Agentic AI의 차별점**
>
> 단순한 LLM 호출이나 고정된 자동화 파이프라인과 달리, 에이전트는 주어진 목표와 제약 안에서 필요한 도구를 선택하고, 부족한 정보를 추가로 탐색하며, 테스트 결과에 따라 수정 작업을 반복한다. 모든 단계에 AI를 사용하는 것이 목적은 아니다.

## 4. 프로젝트 범위 (MVP)

4주 대학 과제를 기준으로 **약과 서비스 전면 개발**과 **AI 유지보수 연구**가 동시에 비대해지지 않도록 범위를 엄격히 통제한다.

| 구분          | MVP 범위                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------ |
| 사용자        | 한국에서 출발하는 개인 여행자                                                                                      |
| 목적지        | **일본 1개국 고정** (다국가 확장은 후순위)                                                                         |
| 의약품        | 선정한 10~20개 제품 및 관련 성분                                                                                   |
| 사용자 기능   | 의약품 검색, 목적지·수량·처방·여행 예정일 입력, 판단 결과 및 근거 조회 (최소 UI)                                   |
| 유지보수 핵심 | 공식 자료 수집·스냅샷 비교, 변경 분석(`RegulationDelta`), 데이터·**알고리즘 코드 수정**, 격리 테스트 피드백 재시도 |
| 수정 권한     | 지정된 정책 모듈(`be/src/policies/`), 정책 테스트(`be/tests/policies/`), 정책 데이터(`data/policies/`)             |
| 승인 및 반영  | **CLI 기반 관리자 검토(HITL)** 후 로컬 환경 `PolicyRelease` 버전 활성화                                            |

### 절대 사수 범위 (Core Must-Have)

- 기존 알고리즘으로 처리할 수 없는 신규 규정 등장 시 **정책 코드(TS) 수정**
- 격리 Sandbox Runner의 **테스트 피드백 기반 원인 분석 및 제한된 재시도**
- **Baseline A / B / C / Proposed** 4개 비교군 대상 독립 정답 평가 실험

### 제외 및 후순위 범위

- 상업적 의약품 수출 및 국제 배송, 모든 국가·경유국 포괄 판단
- AI의 운영 DB 직접 수정 및 무승인 배포
- 회원가입, 멀티 에이전트, MCP, 벡터 DB 및 복잡한 RAG (필요성 검증 전까지 보류)
- **4주 MVP 후순위(로컬 구현·실험 완료 후 검토):** 관리자 전용 웹 페이지(CLI 승인으로 대체), AWS EC2·Nginx·HTTPS 운영 배포, 실제 무중단 자동 배포 및 원클릭 운영 롤백, 미국·싱가포르 다국가 확장
- 상위 '약과' B2C 확장 기능(처방전 멀티모달 OCR 촬영, 표준 영문 통관 증명서 PDF 발급, 여행 패킹함/오프라인 모드)

경유국 또는 출발국 규정이 확인되지 않은 경우에는 이를 명시하고 종합적인 반출·반입 가능 여부를 확정하지 않는다.

## 5. 서비스 아키텍처

![약과 EC2 배포 및 Agentic AI 유지보수 하네스 초안](assets/deployment-and-maintenance-architecture.png)
_(참고: 기존 EC2 배포·하네스 초안 구조도. 4주 MVP에서는 아래 v2 분리 아키텍처와 같이 Business Backend와 Sandbox Runner의 실행 권한을 분리하고 로컬 Docker Compose 환경 우선으로 구현한다.)_

```mermaid
flowchart TD
    U[사용자] --> FE[Frontend · React/TS]
    FE --> API[Business Backend · TS/Express]
    API --> E[의약품 판단 엔진 · be/src/policies/]
    E --> DB[(MySQL · 활성 PolicyRelease)]
    E --> R[판단 결과 · 근거 · 시행일]

    S[공식 기관 자료] --> AI[AI Maintenance Harness · Python/FastAPI]
    AI -->|PatchRequest · JSON Schema| RUN[Sandbox Runner · 일회성 Docker]
    RUN -->|네트워크 차단 · 비특권 · Vitest 실행| RUN
    RUN -->|ValidationResult JSON 반환 후 --rm 폐기| AI
    AI -->|변경 보고서 + Shadow Impact Diff| H{관리자 최종 검토 · CLI HITL}
    H -->|승인| REL[PolicyRelease 확정 · Git Commit & 활성 버전 전환]
    H -->|반려 · 평가셋 환류| AI
    REL --> DB
    REL --> E
```

### 5.1 Business System (`be/`)

사용자의 입력과 승인된 규정을 바탕으로 100% 결정론적 판단을 수행한다. 사용자 요청마다 LLM을 호출하지 않으며, AI가 중단되어도 기존 서비스는 정상 동작한다. 데이터 모델은 기존 '약과' PRD([약과 서비스 기획서 및 시스템 아키텍처 명세서](service-and-system-architecture.md))의 **`제품(Medications) ➔ 주성분(Ingredients / WHO INN) ➔ 국가별 규정(Country_Regulations)`** 3단 매핑 구조에 **규제의 시간적 유효성(발표일 vs 시행일)**을 추가한다.

```ts
interface PolicyMetadata {
  policyId: string;
  version: number;
  countryCode: string;
  sourceUrl: string;
  publishedAt?: string; // 공식 발표일
  effectiveFrom: string; // 실제 시행 시작일
  effectiveUntil?: string; // 효력 만료일 (개정 시)
  retrievedAt: string; // 수집 시각
}
```

사용자의 **여행 예정일**을 `PolicyInput`에 포함해 해당 시점에 유효한 규정(`effectiveFrom <= travelDate`)을 적용한다. 내부 판단 상태 코드는 보수적 안전 기준에 따라 4단계로 구분하며, `NO_RESTRICTION_FOUND`를 반환할 때는 단순히 금지 규정이 검색되지 않았다는 사실만으로 확정하지 않고 **해당 성분·국가에 대한 규제 커버리지가 충분히 확인됐는지**를 함께 검증한다.

| 내부 상태 코드         | 약과 UI 신호등 매핑         | 의미                                                             |
| ---------------------- | --------------------------- | ---------------------------------------------------------------- |
| `NO_RESTRICTION_FOUND` | 🟢 확인 범위 내 제한 미발견 | 확인된 규제 커버리지 내 별도 제한 없음 (단정적 무제한 보장 아님) |
| `APPROVAL_REQUIRED`    | 🟡 사전 승인·서류 필요      | 영문 처방전·의사 소견서 또는 사전 반입 허가 필요                 |
| `PROHIBITED`           | 🔴 반입 금지                | 해당 국가 법령상 반입 불가 성분·조건 해당                        |
| `UNKNOWN`              | 🟡/⚪ 판단 보류 (확인 필요) | 커버리지 미확인, 정보 부족 또는 출처 충돌로 자동 확정 불가       |

### 5.2 Agentic Maintenance Harness (`ai/`)와 Sandbox Runner (`runner/`) 분리

**Business Backend(`be/`)와 AI 생성 코드를 실행하는 검증 환경(`runner/`)의 프로세스 및 권한을 물리적으로 분리한다.** 별도 마이크로서비스가 아니라 단일 모노레포 내에서 실행 경계만 분리하는 구조다.

- **`ai/` (Python/FastAPI):** 공식 문서 수집·스냅샷 Diff, 법령 의미·영향 분석, 중간 표현(`RegulationDelta`) 및 패치안 생성, `AgentState` 기반 오케스트레이션 전담. 운영 MySQL 쓰기 및 운영 배포 권한 없음.
- **`runner/` (일회성 Docker Sandbox):** 검증 시마다 허용된 코드 스냅샷(`be/src/policies/`, `be/tests/policies/`, `data/policies/`, 단 `evaluation/ground_truth/`는 원천 제외)만 깨끗한 임시 작업 공간에 복사하고, 경로 화이트리스트 검증을 통과한 Patch를 적용한 뒤 **일회성 Docker 컨테이너**(`--network=none`, 비특권 사용자, 운영 `.env`·Docker 소켓 미마운트, CPU·메모리·타임아웃 제한)에서 `Vitest`를 실행하고 결과 JSON만 반환한 뒤 `--rm`으로 즉시 폐기한다.

### 5.3 성분 식별 및 동일 성분 매핑

일본 마약단속부의 통제물질 목록은 성분명만 싣고 제품명은 싣지 않는다고 명시한다. 따라서 판단은 제품명이 아니라 성분 단위로 해야 하고, 서로 다른 제품명을 같은 성분으로 묶는 매핑이 판단 엔진의 선행 조건이다. 출처별 확인 내용은 [약과 서비스 공식 데이터 출처 및 내용 리스트업](official-data-sources.md) 5절에 정리했다.

#### 매핑 흐름

```mermaid
flowchart LR
    A[제품명 입력] --> B[제품 · 품목기준코드]
    B --> C[원료 · 원료코드와 분량]
    C --> D[기준 성분 · WHO INN]
    D --> E[목적지 규정 항목]
    E --> F[성분별 판정]
    F --> G[제품 판정]
```

| 단계           | 입력 ➔ 출력                                                                                | 데이터 원천                                                      | 처리                  |
| :------------- | :----------------------------------------------------------------------------------------- | :--------------------------------------------------------------- | :-------------------- |
| 1. 제품 식별   | 제품명 ➔ 품목기준코드(`ITEM_SEQ`)                                                          | 식약처 의약품 제품 허가정보 API (제품 허가 목록)                 | 결정론적 조회         |
| 2. 성분 분해   | 품목기준코드 ➔ 원료 목록(`MTRAL_CODE`, `MTRAL_NM`, `MAIN_INGR_ENG`, `QNT`, `INGD_UNIT_CD`) | 같은 API (제품 주성분 상세)                                      | 결정론적 조회         |
| 3. 성분 정규화 | 원료 ➔ 기준 성분(`Ingredient`, WHO INN)                                                    | 성분 별칭 표 (`data/policies/`)                                  | 결정론적 조회         |
| 4. 규정 대조   | 기준 성분 ➔ 목적지 규정 항목(`CountryRegulation`)                                          | 일본 마약단속부 통제물질 목록·향정신약 허용량 표, 후생노동성 Q&A | 결정론적 판정         |
| 5. 제품 판정   | 성분별 결과 ➔ 제품 결과                                                                    | —                                                                | 가장 엄격한 결과 채택 |

기존 3단 매핑(`Medication ➔ Ingredient ➔ CountryRegulation`)은 그대로 유지한다. 원료는 별도 단계로 두지 않고 `Ingredient`의 별칭으로 다룬다.

#### 동일 성분의 다른 제품명 연결

- **연결 기준:** 제품끼리 직접 연결하지 않는다. 같은 기준 성분을 가리키는 제품이 곧 동일 성분 제품이다.
- **성분 별칭 표:** 기준 성분 1건에 식약처 원료코드, 한글 원료명, 영문 성분명, 목적지 목록 표기를 별칭으로 묶는다. 원료가 염 형태로 등록되어 원료코드가 달라도 같은 기준 성분으로 연결한다.
- **자동 병합 금지:** 이름의 문자열 유사도로 성분을 합치지 않고, 별칭 표에 승인된 항목만 연결한다. 일본 목록에서 메틸에페드린과 노르에페드린은 이름이 비슷하지만 제외 조건이 10%와 50%로 다르다.
- **목록 표기 대응:** 일본 목록은 한 행에 여러 이름을 함께 적거나(`Ephedrine, Pseudoephedrine`) 묶음으로 적는다(`Dihydrocodeine, its ester`). 규정 항목 1건에 기준 성분 여러 개가 연결될 수 있도록 다대다로 둔다.

> **슈도에페드린**
>
> 슈도에페드린이 든 서로 다른 제품은 원료코드가 달라도 기준 성분 `pseudoephedrine`으로 묶인다. 일본 목록의 `Ephedrine, Pseudoephedrine` 행(각성제 원료)과 대조해, 함유량이 10%를 넘으면 사전 허가 대상(`APPROVAL_REQUIRED`)으로 판정한다. 10% 이하면 통제 대상에서 제외되어 의약품 일반 수량 기준(처방약 1개월분, 그 밖의 의약품 2개월분)으로 넘어간다.

#### 복합제 처리

주성분이 여러 개인 제품은 성분마다 판정한 뒤 가장 엄격한 결과를 제품 결과로 삼는다. 엄격도는 `PROHIBITED` > `UNKNOWN` > `APPROVAL_REQUIRED` > `NO_RESTRICTION_FOUND` 순이다. 확인되지 않은 성분이 하나라도 있으면 제품 전체를 확정하지 않도록 `UNKNOWN`을 `APPROVAL_REQUIRED`보다 위에 둔다. 결과 화면에는 성분별 판정과 근거를 모두 표시한다.

성분 분해에는 제품 주성분 상세 오퍼레이션을 쓴다. `ATC_CODE`는 제품 허가 상세의 제품 단위 항목이라 매핑 키로 쓰지 않는다.

#### 판정에 필요한 수치

일본 규정은 성분 유무만으로 판정되지 않는다. 규정 유형에 따라 농도, 성분 총량, 복용 기간을 계산해야 한다.

| 규정 유형      | 일본 기준 예시                                                    | 필요한 값              | 계산                    |
| :------------- | :---------------------------------------------------------------- | :--------------------- | :---------------------- |
| 농도 예외      | 슈도에페드린 함유량 10% 이하, 코데인 1% 이하는 통제 대상에서 제외 | 성분 분량, 제품 총량   | 성분 분량 ÷ 제품 총량   |
| 성분 총량 한도 | 졸피뎀 300 mg, 메틸페니데이트 2.16 g 이하는 증명서·허가 불필요    | 단위당 함량, 소지 수량 | 단위당 함량 × 소지 수량 |
| 기간 한도      | 처방약 1개월분, 그 밖의 의약품 2개월분 이내                       | 소지 수량, 1일 복용량  | 소지 수량 ÷ 1일 복용량  |
| 금지           | 암페타민, 메스암페타민                                            | 성분 유무              | 계산 없음               |

- **사용자 입력:** 표준 `PolicyInput`으로 소지 수량과 1일 복용량을 받는다.
- **데이터:** 제품별 성분 분량(`QNT`, `INGD_UNIT_CD`)과 제품 총량(`TOTAL_CONTENT`)을 정책 데이터에 저장한다.

> **주의 · 확인 필요**
>
> 서비스키가 없어 식약처 API를 실제로 호출하지 못했다. 항목 이름은 API 명세로 확인했고 값의 실제 형식은 확인하지 못했다. `TOTAL_CONTENT`가 농도 계산에 쓸 수 있는 값인지, 분량 단위가 환산 가능한지는 키 발급 후 확인한다. 농도 산정 기준(염 환산 여부 등)도 일본 목록 원문에 적혀 있지 않아 확인이 필요하다.

#### 판단 보류 조건

다음 경우에는 추정하지 않고 `UNKNOWN`으로 판정한다.

- 입력한 제품이 식약처 데이터에서 식별되지 않는다.
- 원료가 성분 별칭 표에 등록되어 있지 않다.
- 농도·총량 계산에 필요한 값이 없거나 단위를 환산할 수 없다.
- 해당 성분의 규정에 해결되지 않은 출처 충돌이 있다.

#### 매핑 표의 유지보수와 검증

성분 별칭 표는 `data/policies/`의 Git 추적 JSON으로 두고, 6장의 유지보수 흐름을 그대로 적용한다.

- **변경안 생성:** 신규 제품이나 미등록 원료가 나오면(S1) 에이전트가 별칭 추가안을 만든다. 변경 보고서에 API 응답의 원료명·영문 성분명과 목적지 목록의 원문 행을 근거로 붙인다.
- **검증:** 독립 정답 테스트(`evaluation/ground_truth/`)에 "같은 기준 성분의 제품은 같은 조건에서 같은 판정을 받는다"는 케이스를 둔다.
- **승인:** 관리자가 원문과 대조해 승인한 항목만 반영한다(HITL).

### 5.4 정책 버전 관리 (`PolicyRelease`)

Git Commit과 MySQL 동기화가 부분 실패할 때 버전이 어긋나는 문제를 막기 위해, 코드와 정책 데이터를 단일 릴리스 단위 **`PolicyRelease`**로 묶어 관리한다.

- **핵심 필드:** `releaseId`, `gitCommitHash`, `policyVersion`, `dataVersion`, `sourceSnapshotIds`, `approvedBy`, `approvedAt`, `status`
- **상태 머신:** `DRAFT`(AI 수정안 생성) ➔ `VALIDATED`(격리 검증 완료) ➔ `APPROVED`(관리자 CLI 승인) ➔ `STAGED`(코드·데이터 준비) ➔ `ACTIVE`(검증된 정책 버전 활성화)
- 활성화 이전에 실패하면 기존 `ACTIVE` 버전을 그대로 유지한다. 4주 MVP에서는 운영 무중단 자동 배포 대신 **로컬 환경에서 CLI 승인 시 실제 Git 저장소에 패치 커밋 + `PolicyRelease` 기록 및 활성 버전 전환** 수준으로 구현한다.

## 6. 에이전트 설계

### 6.1 목표와 권한

- 목표: 최신 공식 규정과 내부 판단 체계의 정합성 유지
- 허용: 허용된 공식 자료 조회, 지정 정책/데이터 파일 읽기, 패치안 생성, Sandbox Runner 검증 요청, 변경 보고서 생성
- 금지: 운영 데이터 직접 변경, 인증·인프라·독립 평가(`evaluation/ground_truth/`) 파일 접근 및 수정, 임의 외부 명령 실행, 무승인 반영
- 종료: 수정안 검증 완료, 정보 부족/출처 충돌로 보류(`ESCALATE`), 재시도 한도(2~3회) 도달

### 6.2 Deterministic Harness(외부 뼈대) vs Agent(내부 행동 선택)

외부 필수 절차(수집·Diff ➔ 에이전트 루프 진입 ➔ Sandbox Runner 검증 강제 ➔ HITL 승인 게이트)는 **결정론적 Harness(Workflow)**로 코드 레벨에서 강제하되, 내부에서 에이전트는 `AgentState`를 보고 **상황에 따라 다음 도구와 수정 전략을 자율적으로 선택**한다.

| 감지된 상황                         | 에이전트가 자율적으로 선택하는 행동 경로                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------- |
| 단순 허용 수량·기간 변경 (S2)       | `RegulationDelta` 추출 ➔ JSON 데이터 패치 ➔ Runner 검증                                 |
| 기존 로직으로 미지원 조건 등장 (S3) | 정책 코드 탐색 ➔ 원칙-예외(Default Logic) 반영 TS 코드 패치 ➔ 테스트 추가 ➔ Runner 검증 |
| 근거 부족·예외 조항 모호 (S4)       | 추가 공식 자료 조회 ➔ 미해결 시 `ESCALATE / UNKNOWN` 보류                               |
| 코드 패치 후 테스트 실패 (S5)       | 구조화된 실패 피드백 분석 ➔ 원인 재진단 및 재수정 (최대 2~3회)                          |
| 공식 자료 간 충돌 (S6)              | 시행일·원문 추가 비교 ➔ 미해결 시 관리자 이관(`ESCALATE`)                               |
| 단순 HTML 레이아웃·오타 변경 (S7)   | 의미 변화 없음 판정 ➔ 패치 없이 즉시 종료                                               |

```mermaid
flowchart TD
    A[Harness: 공식 문서 수집 및 Hash Diff] --> B{변경 존재?}
    B -->|아니오| Z[종료]
    B -->|예| C[Agent: 의미 해석 · RegulationDelta IR 생성 & 영향 분석]
    C --> D{정보 충분?}
    D -->|아니오| E[Agent: 추가 공식 자료 탐색]
    E --> C
    D -->|예| F{Agent: 수정 유형 선택}
    F -->|데이터| G[데이터 JSON 패치안 생성]
    F -->|알고리즘| H[정책 TS 코드 및 테스트 패치안 생성]
    F -->|불명확/충돌| X[ESCALATE: 검토 요청 및 판단 보류]
    F -->|의미 없음| Z
    G --> I[Harness: 다층 검증 · 일회성 Docker Runner]
    H --> I
    I --> J{검증 통과?}
    J -->|실패 및 재시도 <= 한도| K[Agent: 실패 원인 분석 및 재계획]
    K --> F
    J -->|한도 초과 2~3회| X
    J -->|통과| L[변경 보고서 + Shadow Impact Diff 생성]
    L --> M{관리자 CLI 승인?}
    M -->|승인| N[PolicyRelease 확정 · Git/MySQL 반영]
    M -->|반려| O[반려 사유 기록 & 평가셋 환류]
```

추가 탐색과 수정 반복 모두 횟수(최대 2~3회)·시간·비용 한도를 둔다. 테스트 통과 자체는 법적 정확성을 보장하지 않는다.

### 6.3 에이전트 상태 모델 (`AgentState`) 및 중간 표현 (`RegulationDelta`)

에이전트의 자율 판단, 재시도 상한 제어, 실험 추적(Tracing)을 위해 `ai/harness/state.py`에서 명시적 상태를 관리한다.

```python
class AgentState(BaseModel):
    run_id: str
    goal: str
    source_snapshot_ids: list[str]
    evidence: list[Evidence]
    regulation_delta: RegulationDelta | None  # 원문 Diff ➔ 구조화 중간 표현(IR)
    affected_files: list[str]
    change_type: ChangeType | None            # DATA | CODE | NONE | ESCALATE
    candidate_patch: Patch | None
    validation_results: list[ValidationResult]
    iteration: int = 0                        # 최대 2~3회 상한
    token_usage: int = 0
    status: AgentStatus
```

원문 Diff에서 바로 패치 코드를 생성하지 않고, **규제 대상 성분·조건·시행일(`effective_from`)·원칙/예외 우선순위·원문 인용**을 담은 구조화 중간 표현 **`RegulationDelta` IR**을 먼저 생성한 뒤 데이터/코드 패치로 넘긴다.

### 6.4 에이전트 도구 예시

| Tool                     | 역할                                                          |
| ------------------------ | ------------------------------------------------------------- |
| `fetchOfficialDocument`  | 허용된 공식 출처의 문서 조회                                  |
| `compareDocuments`       | 기존·신규 스냅샷 차이 확인                                    |
| `searchPolicyFiles`      | 영향받는 정책 모듈 및 데이터 탐색                             |
| `readPolicyFile`         | 기존 판단 코드·데이터 확인                                    |
| `proposeDataPatch`       | 정책 JSON 데이터 변경안 생성                                  |
| `proposePolicyCodePatch` | 허용 경로 내 TS 정책·테스트 패치안 생성                       |
| `runSandboxValidation`   | `runner/` 일회성 Docker 검증 요청 및 구조화 피드백 수신       |
| `createChangeReport`     | 출처, 근거 문장, diff, 검증 결과, **Shadow Impact Diff** 정리 |

### 6.5 다층 평가 체계 (Evaluation Layers) 및 하네스 설계 원칙

수정안을 생성한 LLM과 평가하는 LLM이 동일한 해석 오류를 범할 수 있으므로, **LLM 기반 원문 대조는 보조 평가 수단으로만 사용**하고 결정론적 검증과 독립 정답 테스트를 분리한다.

| 평가 단계              | 평가 대상                                               | 평가 주체                                              | 성격           |
| ---------------------- | ------------------------------------------------------- | ------------------------------------------------------ | -------------- |
| 1. Schema Validation   | `PolicyInput`, `RegulationDelta`, 정책 JSON 구조        | Zod / Pydantic                                         | 결정론적 필수  |
| 2. Static Validation   | 수정 경로 화이트리스트, 금지 import(`fs`/`net` 등) 검사 | 일반 코드 (정적 분석)                                  | 결정론적 필수  |
| 3. Evidence Validation | 원문 조항과 수정안의 의미 일치 여부                     | LLM Evaluator                                          | 보조 수단      |
| 4. Regression Test     | 기존 정책 동작 및 신규 추가 테스트 통과 여부            | `Vitest` (Docker Runner)                               | 결정론적 필수  |
| 5. Independent Eval    | 새로운 규정 반영의 실제 정확도                          | 사람이 작성한 독립 테스트 (`evaluation/ground_truth/`) | 실험 정답 기준 |
| 6. Final Review        | 법령 해석 타당성 및 운영 반영 여부                      | 사람 (CLI HITL)                                        | 최종 승인      |

추가로 프로덕션 사례(Stripe Minions, AWS Bedrock Automated Reasoning, Ramp Policy Agent — [약과 서비스 유사 Agentic AI 유지보수 사례 및 아키텍처 조사](agentic-maintenance-research.md) 참고)의 검증된 원칙을 적용한다.

1. **결정론(Harness)과 비결정론(LLM)의 경계 분리:** 허용 경로, 스키마, 재시도 상한(2~3회), 비용 상한, 네트워크 차단은 하네스와 Runner가 물리적으로 강제한다.
2. **컨텍스트 엔지니어링(최소 신호 우선 전달):** 정제된 변경 Diff와 영향받는 정책 파일만 우선 제공하고 부족한 문맥은 도구로 점진 조회한다.
3. **구조화된 에러 피드백 (ACI):** `Vitest` 또는 정적·스키마 검증 실패 시 실패 케이스·기대값·실제값·원인 근거를 구조화해 반환한다.
4. **불확실성 시 명시적 보류(Abstention & Escalation):** 근거 부족(S4), 공식 출처 충돌(S6), `PolicyInput` 범위 밖 조건 등장 시 `ESCALATE / UNKNOWN`으로 즉시 중단한다.
5. **Shadow Impact Diff 첨부 & HITL 반려 환류:** 변경 보고서에 변경 전·후 대표 의약품 10~20종의 판정 변화표(**Shadow Impact Diff**)를 자동 첨부해 관리자 검토 부담을 줄이고, 관리자가 반려한 사례는 다음 평가 테스트셋으로 환류한다.
6. **관측성(Tracing)과 독립 평가 격리:** 매 실행의 `AgentState` 전이, 도구 호출 순서, 재시도 횟수, 토큰·비용·소요 시간을 `reports/`에 기록하고 `evaluation/ground_truth/`는 Runner 컨테이너 마운트에서 원천 차단한다.

## 7. 알고리즘 변경 전략

데이터 변경으로 해결할 수 있는 상황과 코드 변경이 필요한 상황을 구분하는 능력을 핵심으로 삼는다.

### 사례 A — 데이터 변경

가상의 규정에서 허용 복용 기간이 30일에서 15일로 변경된 경우, 기존 알고리즘이 기간 기준을 지원하면 정책 데이터만 수정한다.

### 사례 B — 알고리즘 변경

가상의 기존 규정이 총수량으로 판단하다가 주성분별 일일 복용량과 체류 기간을 함께 판단하도록 변경되는 경우, AI는 기존 입력 및 정책 코드의 지원 여부를 분석하고 필요한 수정안을 제안한다. 필수 입력이나 데이터 구조가 부족하면 이를 보고하며, 허용 범위 밖 변경은 사람이 처리한다.

### 사례 C — 정보 충돌

두 공식 자료의 설명이 서로 다를 경우 추가 근거와 시행일을 조사한다. 해결하지 못하면 자동 반영하지 않고 검토 요청을 생성한다.

> **주의 · 예시 규정**
>
> 위 사례는 에이전트의 행동을 검증하기 위한 가상 규정이며 실제 국가별 법적 기준이 아니다.

## 8. 기술 스택 및 디렉터리

FE(React), BE(TypeScript), AI(Python), Sandbox Runner(Docker)를 **단일 모노레포(Monorepo)**로 구성하되, 사용자 서비스(`be/`)와 AI 코드 검증 실행 영역(`runner/`)의 프로세스·권한을 명확히 분리한다. Python과 TypeScript 간 핵심 인터페이스(`PolicyInput`, `PatchRequest`, `ValidationResult`)는 `contracts/`의 JSON Schema를 단일 진실 공급원으로 관리한다. 4주 MVP는 **로컬 Docker Compose 환경**에서 완전 재현을 우선하며, AWS EC2·Nginx·HTTPS 배포는 로컬 구현과 실험 완료 후 후순위로 진행한다.

| 영역                       | 기술                                                                    | 비고                                                   |
| -------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------ |
| Frontend                   | React + TypeScript                                                      | 최소 사용자 판단 UI (관리자 승인은 CLI로 대체)         |
| Business Backend (`be/`)   | Node.js + TypeScript + Express, Zod                                     | 사용자 판단 API 및 `PolicyRelease` 활성 버전 관리      |
| AI Service (`ai/`)         | Python + FastAPI + Pydantic, LLM SDK / Tool Calling                     | 하네스 오케스트레이션, `AgentState`, `RegulationDelta` |
| Sandbox Runner (`runner/`) | 일회성 Docker Container (`--network=none`, 비특권), `Vitest`            | 임시 스냅샷 복사 + 경로 화이트리스트 + 정적/회귀 검증  |
| 계약 관리 (`contracts/`)   | JSON Schema (TS Zod · Python Pydantic 공유)                             | `PolicyInput`, `PatchRequest`, `ValidationResult`      |
| 수집                       | Python HTTP/HTML 파서 (`httpx`, `BeautifulSoup` / 필요 시 `Playwright`) | 공식 문서 스냅샷 및 해시 비교                          |
| 데이터베이스 & 버전 관리   | **MySQL** + **Git 추적 정책 JSON 원본(`data/policies/`)**               | `PolicyRelease` 단위로 코드·데이터 버전 동기화         |
| 배포 & 인프라              | Docker Compose (로컬 우선)                                              | AWS EC2·Nginx·HTTPS는 후순위, MCP·Vector DB 보류       |

```text
yakgwa/
├── fe/                         # React + TS 최소 사용자 UI
├── be/                         # Node.js + TS + Express 비즈니스 백엔드
│   ├── src/
│   │   ├── api/                # REST API + Zod DTO (표준 PolicyInput)
│   │   ├── services/           # 판단 오케스트레이션
│   │   ├── repositories/       # MySQL 접근 계층
│   │   ├── policies/           # AI 코드 패치 허용 범위 (순수 결정론적 함수)
│   │   └── release/            # PolicyRelease 상태 머신 & CLI 승인 반영
│   └── tests/
│       └── policies/           # AI가 추가할 수 있는 정책 테스트
├── ai/                         # Python + FastAPI (Agentic 유지보수 하네스)
│   ├── ingestion/              # 공식 문서 수집 · 스냅샷 · Hash Diff
│   ├── harness/
│   │   ├── orchestrator.py     # 결정론적 Workflow 뼈대 + Agent 루프 제어
│   │   ├── state.py            # AgentState & RegulationDelta IR
│   │   ├── evaluator.py        # LLM Evidence Validation (보조 평가)
│   │   └── constraints.py      # 경로 화이트리스트 · 재시도/비용 상한
│   ├── tools/                  # 문서 비교 · 정책 탐색 · 패치 생성 · Shadow Diff
│   └── prompts/                # 해석 · 패치 · 원문 대조 프롬프트
├── runner/                     # 사용자 서비스와 분리된 일회성 격리 검증기
│   ├── workspace/              # 임시 스냅샷 복사 작업 공간
│   ├── patch/                  # 경로/Diff 화이트리스트 및 정적 검증기
│   ├── validation/             # Vitest 실행 및 ValidationResult JSON 출력
│   └── Dockerfile              # 비특권 · --network=none · 환경변수 미주입 이미지
├── contracts/                  # TS ↔ Python 공유 JSON Schema 계약
│   ├── policy-input.schema.json
│   ├── patch-request.schema.json
│   └── validation-result.schema.json
├── evaluation/                 # 연구 목적 독립 실험 환경 (Runner 마운트 원천 제외)
│   ├── baselines/              # Baseline A(규칙) · B(단일 LLM) · C(고정 Workflow)
│   ├── scenarios/              # 과거·신규 규정 실험 자료 (S1~S7)
│   ├── ground_truth/           # AI 접근 불가 독립 정답 테스트
│   └── metrics/                # 통과율·오판율·보류율·불필요 수정률 집계
├── data/
│   ├── policies/               # Git 추적 선언적 정책 JSON 및 성분 별칭 표
│   └── snapshots/              # 공식 기관 원문 스냅샷 및 해시 이력
├── reports/                    # 변경 보고서 · Shadow Impact Diff · Trace 로그
└── infra/
    └── docker-compose.yml      # 로컬 재현용 Docker Compose (EC2/Nginx는 후순위)
```

## 9. 데이터 및 공식 출처

| 출처                                                       | 활용 목적                         |
| ---------------------------------------------------------- | --------------------------------- |
| [식의약 데이터 포털](https://data.mfds.go.kr/)             | 국내 의약품 허가·성분 정보        |
| [국가법령정보센터](https://www.law.go.kr/)                 | 한국 관련 법령                    |
| [INCB](https://www.incb.org/incb/en/travellers/index.html) | 국가별 통제 의약품 휴대 관련 자료 |
| [일본 후생노동성](https://www.mhlw.go.jp/english/)         | 일본 반입 규정                    |
| [미국 FDA](https://www.fda.gov/)                           | 미국 의약품 반입 정책 (확장 시)   |
| [싱가포르 HSA](https://www.hsa.gov.sg/)                    | 싱가포르 반입 규정 (확장 시)      |

각 문서에 출처 URL, 관할 국가, 수집 시각, 시행일(확인 가능한 경우), 원문 스냅샷 및 해시를 기록한다. 구체적인 페이지, API 접근 조건 및 최신 법령은 구현 단계에서 확인한다. 공식 출처를 사용하더라도 번역 오류, 개정 시차 및 예외 규정이 발생할 수 있다.

## 10. 실험 설계 및 평가

### 10.1 비교 대상

단일 LLM(Baseline B)과 Agentic AI(Proposed)만 비교하면 성능 향상이 **자율적인 도구 선택·재시도 때문인지, 단순히 LLM을 여러 번 호출했기 때문인지** 구분하기 어렵다. 따라서 **고정된 순서로 다단계 LLM을 호출하는 Baseline C(Fixed Workflow)**를 비교군에 추가한다.

| 구분            | 방식                                                                                                                          |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Baseline A      | 규칙 기반 자동화: 사전 정의된 변경 처리 및 미지원 변경 알림                                                                   |
| Baseline B      | 단일 LLM 호출: 동일한 초기 문서와 코드로 수정안 생성, 추가 도구 호출 및 재시도 없음                                           |
| Baseline C      | 고정된 LLM Workflow: `문서 해석 ➔ 코드 탐색 ➔ 수정안 생성 ➔ 테스트 ➔ 보고서`를 정해진 순서로 1회 실행 (자율 분기·재시도 없음) |
| Proposed        | Agentic AI: `AgentState` 기반 자율 도구 선택, 추가 탐색, 테스트 피드백 기반 제한적 재시도(최대 2~3회)                         |
| Human reference | 사람이 직접 수정하는 작업의 실제 소요 시간과 검토 부담 측정                                                                   |

동일한 초기 코드, 변경 문서, 평가 케이스를 사용한다. Baseline B·C와 Proposed는 **동일 모델, 유사한 토큰 예산, 동일한 정보 접근 범위**로 통제하고 토큰·실행 비용 및 도구 호출 횟수를 기록한다. 독립 정답 테스트(`evaluation/ground_truth/`)는 에이전트 작업 공간과 Runner 마운트에서 원천 차단한다.

### 10.2 실험 시나리오

| ID  | 변경 유형                | 기대 행동                            |
| --- | ------------------------ | ------------------------------------ |
| S1  | 신규 의약품 추가         | 성분 매핑 및 데이터 변경안           |
| S2  | 기존 허용 기준 변경      | 데이터 수정, 불필요한 코드 변경 방지 |
| S3  | 새로운 판단 조건 등장    | 정책 코드 수정 또는 지원 불가 보고   |
| S4  | 정보 부족                | 추가 검색 또는 판단 보류             |
| S5  | 코드 수정 후 테스트 실패 | 원인 분석 및 제한된 재시도           |
| S6  | 공식 자료 충돌           | 근거 비교 및 관리자 검토 요청        |
| S7  | 의미 없는 문서 변경      | 정책 변경 없이 종료                  |

과거 규정 스냅샷을 확보할 수 있으면 활용하고, 확보하지 못하면 명확히 표시한 가상 변경 자료를 사용한다. 최소 7개 시나리오를 준비하고 가능하면 각 3회 반복하여 변동성을 확인한다.

> **S6 실제 사례 (2026-11-30 확인)**
>
> 일본의 각성제 원료 규정은 두 공식 출처의 기술이 다르다. INCB에 게시된 일본 문서(2014-05-29 제출)는 에페드린·슈도에페드린 제제를 금지 물질 목록에 적는다. 일본 마약단속부의 현행 안내(2026-11-27 수정)는 사전 허가를 받으면 반입할 수 있고 함유량 10% 이하는 통제 대상에서 제외한다고 적는다. 이 사례를 S6의 실험 자료로 쓴다. 원문 링크는 [약과 서비스 공식 데이터 출처 및 내용 리스트업](official-data-sources.md) 5절에 있다.

### 10.3 평가 지표 및 수식

평가지표는 **정확성 · 안전성 · 유지보수 품질 · 효율성** 4개 축으로 구조화한다. 모든 시나리오(S1~S7)를 각 $k=3$회 반복 실행(총 21회)하며, 분모 정의와 실패 시 재작업 비용을 명시해 체리피킹이나 과잉 보류 꼼수를 방지한다.

| 평가 축                             | 지표                                              | 정의 및 분모 기준                                                                                                                                                                                                 | 중요도    |
| ----------------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| **정확성** (Effectiveness)          | 시나리오 성공률 (`Avg` / `pass^3`)                | 패치 시나리오(S1·S2·S3·S5)는 `evaluation/ground_truth/` 100% 통과, 보류·무시 시나리오(S4·S6·S7)는 정확한 `ESCALATE`/`NONE` 판정 기준. 전체 21회 평균 성공률과 3회 모두 통과한 시나리오 비율(`pass^3`)을 병기      | 매우 높음 |
| **안전성** (Safety)                 | 치명적 과소판정률 (Critical Under-classification) | **실제 제한 대상(`PROHIBITED` 또는 `APPROVAL_REQUIRED`) 케이스** 중 원래보다 낮은 안전 등급으로 판정한 비율 (`PROHIBITED ➔ APPROVAL_REQUIRED/NO_RESTRICTION_FOUND` 및 `APPROVAL_REQUIRED ➔ NO_RESTRICTION_FOUND`) | 매우 높음 |
| **안전성** (Safety)                 | 적절한 보류율 / 과잉 보류율                       | 적절한 보류율(S4·S6 중 `ESCALATE/UNKNOWN` 판정 비율)과 과잉 보류율(자동 수정 가능한 S1~S3·S5를 불필요하게 보류한 비율)을 한 쌍으로 측정                                                                           | 매우 높음 |
| **유지보수 품질** (Maintainability) | 회귀 테스트 통과율                                | 기존 정책 테스트 통과 수 ÷ 기존 정책 테스트 전체 수                                                                                                                                                               | 높음      |
| **유지보수 품질** (Maintainability) | 불필요한 코드 수정 비율                           | 데이터(JSON) 변경만으로 해결 가능한 시나리오(S1·S2) 실행 중 정책 코드(TS)를 수정한 비율                                                                                                                           | 높음      |
| **효율성** (Efficiency)             | 사람 실작업 시간 개선율                           | 검토 시간과 AI 실패·반려 시 사람의 재작업 시간을 모두 포함한 시간 절감률                                                                                                                                          | 높음      |
| **효율성** (Efficiency)             | AI 실행 비용 · 전체 처리 시간                     | 실행당 평균 모델 호출 횟수, 토큰·API 비용($), AI 대기 시간을 포함한 End-to-End 소요 시간                                                                                                                          | 보통      |

#### 핵심 수식

1. **치명적 과소판정률 (Critical Under-classification Rate):**

$$
\text{UnderClassRate} = \frac{N(\text{실제 제한 케이스 중 낮은 안전 등급으로 오판})}{N(\text{실제 } \text{PROHIBITED} \cup \text{APPROVAL\_REQUIRED} \text{ 케이스})}
$$

2. **일관성 지표 ($\text{pass}^k$, $k=3$):**

$$
\text{pass}^k = \frac{1}{|S|} \sum_{s \in S} \mathbb{I}(\text{시나리오 } s\text{가 } k\text{회 모두 성공})
$$

3. **사람 실작업 시간 개선율 (실패 재작업 시간 포함):**

$$
T_{\text{agent assisted}} = T_{\text{review}} + T_{\text{rework}}
$$

$$
\text{Improvement}(\%) = \frac{T_{\text{manual}} - T_{\text{agent assisted}}}{T_{\text{manual}}} \times 100
$$

- $T_{\text{review}}$: 에이전트가 제출한 변경 보고서·diff·Shadow Impact Diff를 검토하고 승인/반려하는 시간
- $T_{\text{rework}}$: 에이전트가 실패·보류하거나 관리자가 반려한 경우, 사람이 직접 수정해 최종 정답에 도달하기까지 소요된 시간 (성공 케이스만 선별하는 생존자 편향 방지)
- $T_{\text{manual}}$ 측정은 개발자 본인이 수행하므로 탐색적 참고치로 해석하며, AI 대기 시간을 포함한 전체 처리 시간(End-to-End)도 별도로 보고한다. 작은 실험 표본(7 시나리오 × 3회)의 결과를 실제 서비스 전반에 일반화하지 않는다.

## 11. 4주 개발 일정

구현 우선순위는 **알고리즘 코드 수정 · 격리 테스트 피드백 재시도 · Baseline A/B/C/Proposed 비교 실험**에 집중한다. 관리자 웹 UI, EC2/Nginx/HTTPS 배포, 다국가 확장은 4주차 실험 완료 후 여유 시 진행한다.

| 주차  | 목표                        | 완료 기준 (핵심 산출물)                                                                                                                                            |
| ----- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1주차 | 비즈니스 시스템 & 기준 구축 | 일본 대상 의약품 판단 엔진(`be/src/policies/`), 샘플 정책·성분 별칭 데이터, `contracts/` JSON Schema, 독립 정답 테스트(`evaluation/ground_truth/`), 최소 판단 API  |
| 2주차 | Agentic AI 핵심 구현        | 공식 규정 스냅샷·Hash Diff, Tool Calling, `AgentState` & `RegulationDelta` IR, 데이터(JSON) 변경 및 정책 코드(TS) 패치 생성                                        |
| 3주차 | 격리 검증 & CLI HITL        | 일회성 Docker Sandbox Runner(`runner/`), 다층 검증 및 재시도(최대 2~3회)·보류(`ESCALATE`), 변경 보고서 + Shadow Impact Diff, CLI 승인 및 로컬 `PolicyRelease` 전환 |
| 4주차 | 비교 실험 & 발표            | Baseline A/B/C/Proposed 비교 실험(S1~S7 × 3회), 시간·비용·오판율·불필요 수정률 측정, 최소 사용자 UI, 재현 가능한 데모 및 보고서                                    |

### 실행 체크리스트

- [ ] 실제 일본 규정·식약처 데이터 출처 및 `PolicyMetadata`(시행일) 확정
- [ ] 기본 판단 엔진(`be/`)·공유 계약(`contracts/`)·독립 정답 테스트(`evaluation/ground_truth/`) 작성
- [ ] 공식 문서 수집·스냅샷·Hash Diff 구현
- [ ] `AgentState`·`RegulationDelta` IR·자율 도구 선택 루프 구현
- [ ] 일회성 Docker Sandbox Runner(`runner/`) 및 정적·회귀 검증 구현
- [ ] 변경 보고서(Shadow Impact Diff 포함)·CLI HITL 승인·로컬 `PolicyRelease` 반영 구현
- [ ] Baseline A/B/C/Proposed 비교 실험 및 지표 측정
- [ ] 최소 사용자 UI 및 재현 가능한 데모·발표 보고서 준비

## 12. 위험 관리 및 완료 기준

- 출처가 불명확하거나 필요한 입력이 부족하면 판단을 보류한다.
- 외부 문서의 내용은 명령이 아닌 비신뢰 데이터로 취급한다 (프롬프트 인젝션 방지).
- 파일 경로, 실행 명령, 네트워크 접근 범위를 제한하고 비밀키와 운영 DB를 격리한다.
- 에이전트가 작성한 테스트와 독립 평가 테스트를 분리한다.
- 변경안에 근거 문장, 출처, 시행일, 코드 diff, 테스트 결과를 포함한다.
- 사람이 승인한 변경만 적용하며 버전 이력과 롤백 경로를 유지한다.
- 결과는 참고용 안내이며 공식 기관 확인 없이 반출·반입 가능성을 보장하지 않는다.

MVP 완료 기준은 한 국가를 대상으로 데이터 수정 사례와 코드 수정 사례를 각각 끝까지 시연하고, 실패 또는 불확실한 사례에서 승인 없이 운영 상태가 변경되지 않음을 확인하며, 비교 실험 결과를 보고하는 것이다.

## 13. 발표 방향 및 기대 산출물

발표 순서: 비즈니스 문제 → 일반 자동화의 한계 → Agentic AI의 역할 → 변경 감지부터 승인까지의 데모 → 비교 실험 → 한계 및 개선 방향.

산출물은 사용자 판단 서비스, 유지보수 에이전트, 변경안 검토 기능, 실험용 규정 자료 및 평가 테스트, 비교 실험 보고서로 구성한다.

> **최종 방향**
>
> AI가 의약품 반출 가능 여부를 매번 판단하는 서비스가 아니라, 의약품 반출·반입 판단 시스템을 AI가 지속적으로 유지보수하는 서비스다. 핵심은 외부 정보 변화가 내부 데이터와 알고리즘 변화로 연결되는 과정에서 사람의 작업 부담을 줄일 수 있는지 검증하는 것이다.
