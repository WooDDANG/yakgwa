---
title: "약과(Yakgwa) 글로벌 여행객 의약품 규제 시스템 구현 설계서"
version: "1.0"
date: 2026-12-08
status: partially-implemented (MVP core implemented)
baseline: c377cb792ef99107e4d3a95f33bfd9416c0a8deb
tags: [yakgwa, architecture, domain, contract-first, agentic-ai]
---

# 약과 글로벌 여행객 의약품 규제 시스템 구현 설계서

> **목적:** 국제 규제 자료를 바탕으로 공통 도메인 및 입력 계약을 정의하고, 국가별 규제를 JSON으로 확장하며, AI가 공식 규제 변경을 조사하여 실제 백엔드의 변경안을 생성·검증하는 시스템을 구현한다.
>
> **대상:** FE, BE, AI 개발팀 및 정책 검토 담당자. 기존 저장소의 main 커밋 `c377cb7`을 기준으로 작성한 구현 설계서이며, 이후 [#271](https://github.com/WooDDANG/yakgwa/issues/271)의 주요 결정과 MVP 핵심 구현(BE 계약 생성·규칙 handler·Input Registry·판정 세션·coverage, AI 점검기·연구 에이전트·Delta v2·실제 BE 격리 검증·시뮬레이션)이 코드에 반영되었다(각 절의 `결정 반영`·`구현` 주석 참고). 본문 원안과 예시 JSON은 설계 근거와 비교 기준을 남기기 위해 보존하며, 예시 JSON은 운영 정책에 바로 적재하지 않는다. 법률 검토 및 사람 작업(#273, #296) 등 남은 항목은 [§13](#13-남은-결정과-첫-pr)에 정리한다.
>
> **관련 명세:** [#271](https://github.com/WooDDANG/yakgwa/issues/271). 구현 범위, 사용자 스토리, 남은 결정과 겹치는 이슈는 명세 이슈에서 관리한다. 이 문서는 설계 근거와 원본 예시를 보존한다.
>
> **#271 결정 반영 (2026-12-07):** 명세의 [남은 결정 정리](https://github.com/WooDDANG/yakgwa/issues/271)로 일부 원안이 바뀌었다. 본문 원안은 지우지 않고, 바뀐 곳마다 `결정 반영(#271)` 표시를 달았다. 원안과 표시가 다르면 표시를 따른다. 결정 결과와 후속 티켓은 [§13](#13-남은-결정과-첫-pr)에 모았다.

## 0. 핵심 결정 및 구현 범위

| ID  | 결정                                                           | 이유                                                    |
| --- | -------------------------------------------------------------- | ------------------------------------------------------- |
| D01 | 국제 자료를 참조하여 공통 모델 설계, 국가별 공식 규정으로 검증 | 특정 국가의 제도를 글로벌 표준으로 일반화하지 않기 위함 |
| D02 | 여행객 개인용 의약품 휴대 반입으로 범위 제한                   | 상업용 수입·직구와 규제 목적이 다름                     |
| D03 | FE·BE·AI 공통 도메인 계약은 JSON Schema로 관리                 | 언어 및 구현 간 의미 불일치 방지                        |
| D04 | 국가별 JSON은 공통 모델을 보완하는 namespaced 확장             | 기존 입력의 중복 정의 및 국가별 FE 분기 최소화          |
| D05 | 질문은 적용 규칙에서 도출하고 FE는 범용 렌더러로 표시          | 기존 ADR-0008 유지, 질문 목록과 정책의 불일치 방지      |
| D06 | 실제 판정은 BE의 결정론적 엔진만 수행                          | 재현성·감사 가능성 확보                                 |
| D07 | AI는 공식 자료 연구 및 수정안 생성, 사람은 검토·승인           | 법적 해석 오류 및 무단 운영 변경 방지                   |
| D08 | 기존 Git 정책 원본과 PolicyRelease 유지                        | 정책 버전·롤백·이력 보존                                |
| D09 | 시연용 엔진이 아니라 실제 BE를 대상으로 통합 검증              | 데모 성공률과 운영 시스템 성능 분리                     |
| D10 | 정보 부족·충돌·미지원·미검토는 UNKNOWN 또는 검토 요청          | 제한 미발견을 반입 허가로 오인하지 않도록 함            |

> **결정 반영(#271) — D03 변경:** 판정·규정 계약의 원본은 JSON Schema가 아니라 **BE Zod**다. `contracts/`의 JSON Schema와 FE 타입은 BE Zod에서 생성하고, CI가 생성물 diff를 검사한다([#277](https://github.com/WooDDANG/yakgwa/issues/277), [#278](https://github.com/WooDDANG/yakgwa/issues/278), [#279](https://github.com/WooDDANG/yakgwa/issues/279)). 언어 간 의미 불일치를 막는다는 D03의 이유는 그대로이며, 원본 위치만 바뀌었다. 자세한 내용은 §4.3의 표시를 본다.

**MVP:** 한국 출발 → 일본 입국, 여행객 본인 사용 의약품, 지원된 제품 및 규제 범위에 대한 판정, 규칙 기반 동적 추가 질문, 일본 공식 문서 변경 점검, 근거 기반 AI 변경안, 실제 BE 격리 검증, 관리자 승인/반려.

**후속 확장:** 일본 출국, 한국 재입국, 경유, 싱가포르 등 아시아 국가 추가, 신규 규칙 핸들러 생성 자동화 확대. 공통 모델에는 이동 방향 및 경유를 표현할 여지를 두되 MVP가 이를 모두 판정한다고 표시하지 않는다. 상업용 수입, 해외직구, 의약품 추천·복용량 결정, 허가 신청 대행은 제외한다.

## 1. 공식 근거와 조사 방법

### 1.1 국제 → 국가: Top-down 설계, Bottom-up 검증

국제 자료는 공통 용어, 통제 성분 및 규제 요소를 찾는 기준으로 활용한다. 국제협약이나 안내의 값을 개별 국가의 반입 허용 조건으로 자동 상속하지 않는다. 국가별 규칙은 관할권, 적용 대상, 시행일 및 예외를 공식 문서로 확인한 후 활성화한다.

| 출처                                                                  | 활용                                                    | 한계                                                     |
| --------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------- |
| [S01] UN 여행객 통제 의약품 가이드라인, 2003, §11–14, §19–22, Annex I | 세관·보건 관계기관의 협력, 증빙 및 의약품 정보 모델     | 국제 통제 의약품 대상 권고; 일반약 전체의 강제 표준 아님 |
| [S02] WCO 개정 교토협약 Specific Annex J Ch.1                         | 여행객 휴대품 통관의 참조 구조                          | 모든 국가에 동일한 의약품 반입 기준을 부과하지 않음      |
| [S03] 일본 세관 FAQ 1805/1806 및 Passenger Clearance                  | 세관이 타 법령의 규제 및 필요 승인 여부를 확인하는 구조 | 일반 개인수입도 포함하므로 여행객 휴대 조건을 별도 확인  |
| [S04] 일본 후생노동성(MHLW) 여행객 안내 및 개인수입 FAQ               | 일반적인 수량·분류·수입확인증 기준                      | 예외 및 통제 성분은 별도 확인                            |
| [S05] 일본 마약단속부(NCD) Application Guidance                       | 특별 통제 성분, 허가·의사 증빙·금지 및 예외             | 성분별·제형별 원문과 별표 검증 필요                      |

일본은 세관과 보건 관련 기관의 연계가 공식 문서에 나타난다. 이는 모든 약을 두 기관이 개별 심사한다는 의미는 아니다. 일부는 보건당국 기준의 예외 범위에서 세관 확인만으로 처리된다. 국제 가이드라인 역시 관계기관 협력을 제시하지만 모든 국가의 조직도나 절차가 동일하다는 근거는 아니다.

### 1.2 정책 영역과 기관은 별도로 모델링

```text
International reference (UN / INCB / WCO)
    └── references (not inheritance)
National jurisdiction (JP, KR, SG ...)
    ├── CUSTOMS                : 국경 확인 및 신고 절차
    ├── PHARMACEUTICAL         : 일반 의약품 반입 규제
    └── CONTROLLED_SUBSTANCE   : 특별 통제 성분 규제
          └── authorities / sources / rules / exceptions
```

규제 영역은 약과의 분류 체계이고, 기관은 실제 관리 주체다. 한 규칙에 여러 기관·출처가 관련될 수 있고 한 기관이 여러 영역을 담당할 수 있다. 일본의 세관·MHLW·NCD 자료를 우선 등록한다. 동일 문서가 다른 문서를 인용하거나 보완한다면 방향성 있는 참조 관계를 저장한다.

### 1.3 국제 양식과 약과의 대응

[S01] Annex I(본문 13–14쪽, PDF 21–22번째 페이지)은 증명서 발급 정보, 처방 의사, 환자, 의약품, 발급기관을 구분한다. 아래는 원본의 의미를 참고한 약과 자체 모델이다.

| 공식 양식의 정보 영역    | 약과 엔티티 / 값                   | 처리 방식                                         |
| ------------------------ | ---------------------------------- | ------------------------------------------------- |
| 환자 및 목적지           | Traveller, Travel.destination      | MVP는 목적지 중심, 신원 정보 미수집               |
| 의약품 제품 및 제형      | MedicinalProduct                   | 검토된 품목 카탈로그에서 조회                     |
| 성분 식별과 농도         | Ingredient, Substance              | WHO INN, 함량 기준 및 출처 보존                   |
| 휴대 수량·총 성분량      | CarriedMedication, IngredientTotal | 수량 입력 후 시스템 계산                          |
| 용법·치료 기간           | DailyDose, SupplyDuration          | 필요 시 추가 입력, 시스템 계산                    |
| 발급일·유효기간·발급기관 | Document, Authority                | 필요 서류 안내 중심, 보유 여부는 선택적 추가 입력 |
| 처방 의사 및 환자 신원   | Physician / Patient identity       | 실제 허가 대행 범위가 아니므로 MVP 미수집         |

여행 날짜·경유·국가별 추가 정보는 약과의 확장 필드이지 국제 양식에 모두 명시된 필드라는 의미가 아니다. 국제 성분 통제 분류와 국가별 금지·허가 분류도 분리한다.

## 2. 기존 코드 분석 및 해결 과제

기준 커밋: [c377cb7](https://github.com/WooDDANG/yakgwa/commit/c377cb792ef99107e4d3a95f33bfd9416c0a8deb).

| 우선순위 | 기존 코드 / 사실                                                                                  | 해결 방향                                                  |
| -------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| P0       | `ai/api/worker.py`의 기본 실행 대상이 `DEMO_TARGET`                                               | 실제 BE용 Target 및 검증 어댑터 구축                       |
| P0       | `ai/core/target.py`는 `conditions.json`, `registry.ts`, 국가별 단일 JSON을 전제                   | 실제 Git 정책 파일 구조 및 BE 의존성에 맞게 변경           |
| P0       | AI `ingredient_inn`, `condition_type`, `value` 중심 모델 vs BE `target`, `ruleType`, `parameters` | BE 모델 기반 canonical rule 및 delta 계약 통일             |
| P0       | `official_sources` 요청은 `ai/api/worker.py` 및 `ai/api/app.py`에서 미지원/501                    | Checker → Research → Patcher의 실제 실행 연결              |
| P0       | FE의 `AssessmentRequest`/`FollowUpQuestion`와 BE DTO가 별도 정의                                  | 공통 요청·응답 스키마와 자동 계약 검사                     |
| P1       | `TRAVELER_DAILY_DOSE` 한 가지 질문 유형에 결합                                                    | field registry, 범용 질문/답변 및 renderer 도입            |
| P1       | `ai/checker/triage.py` 규칙 매칭은 성분 중심                                                      | ALL/분류/성분군/제형 등 대상 표현 지원 및 미지원 명시      |
| P1       | BE `assessment.ts`가 여러 규칙 분기를 직접 관리                                                   | 기존 계산을 보존하면서 handler descriptor 및 registry 추출 |
| P1       | 정책 시행일 판정이 현재 `reviewedOn` 중심                                                         | 여행일 기반 평가를 후속 단계에서 명시적으로 전환           |
| P1       | 출처 등록이 수집 설정 중심                                                                        | 규제 의미·관련 문서·관할권·원문 버전 관계 등록             |

유지할 부분: `data/policies/` Git 정본, Prisma 적재 및 PolicyRelease, ADR-0006/0008, 성분 합산 및 함유 비율 계산, 공식 근거 없는 경우 UNKNOWN, Docker 검증, 독립 정답 평가, 사람 승인, 기존 네 가지 판정 상태.

기존 2026-12-06 패치 평가의 35회 중 34회 성공(97.1%)은 시나리오/시연용 엔진에 대한 기록이다. 공식 문서에서부터 실제 BE 판정까지의 성능으로 주장하지 않는다. 이 문서에서는 해당 평가를 다시 실행하지 않았다.

## 3. 목표 아키텍처

```mermaid
flowchart TD
    I[국제 참조 자료] --> K[Regulatory Knowledge]
    J[국가별 공식 규제 문서] --> K
    J --> C[Checker: 수집 및 변경 감지]
    K --> A[Research Agent: 근거 탐색 및 해석]
    C --> A
    R[Shared Contracts / Registry] --> A
    R --> B[BE Policy Engine]
    R --> F[FE Dynamic Renderer]
    A --> D[Canonical Regulation Delta]
    D --> P[Patcher: 데이터 또는 코드 변경안]
    P --> V[실제 BE Sandbox 검증]
    V --> H{Human Review}
    H -->|승인 및 배포| G[Git Policy Source / PolicyRelease]
    H -->|반려| X[수정안 보존 / 재검토]
    G --> B
    F -->|최초 입력 및 답변| B
    B -->|판정 및 추가 질문| F
```

두 실행 흐름을 분리한다. 사용자 판정 경로에서는 LLM을 호출하지 않는다. AI 유지보수 경로에서는 사용자 개인정보를 전달하지 않고 규제 문서, 정책, 스키마, 합성 테스트 입력만 다룬다. 승인되지 않은 제안은 사용자 판정에 반영되지 않는다.

### 3.1 논리적 도메인 경계

| 모듈                                 | 주요 엔티티 / 책임                                                                                          |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Regulation (Core)                    | Jurisdiction, Authority, RegulatorySource, RegulatoryRule, Evidence, PolicyRelease                          |
| Assessment (Core)                    | AssessmentRequest, AssessmentContext, RuleEvaluation, AssessmentResult, InputResolver                       |
| Medication (Supporting)              | MedicinalProduct, Ingredient, Substance, DestinationClassification, IngredientTotal                         |
| Travel (Supporting)                  | Traveller, Itinerary, BorderCrossing, CarriedMedication, DocumentClaim                                      |
| Regulatory Intelligence (Supporting) | SourceRegistry, DocumentSnapshot, ChangeEvent, ResearchFinding, RegulationDelta, Proposal, ValidationResult |

이는 기존 레이어 구조를 모두 갈아엎거나 마이크로서비스 5개를 만든다는 뜻이 아니다. 현행 FE/BE/AI 배치를 유지하고 모듈 경계와 데이터 계약부터 통일한다.

## 4. 공통 엔티티와 입력 계약

### 4.1 공통 엔티티

| Entity            | 대표 필드                                                           | 책임 / 출처                                |
| ----------------- | ------------------------------------------------------------------- | ------------------------------------------ |
| Traveller         | residenceCountry (optional)                                         | 필요 시 사용자가 입력, 여권번호 미수집     |
| BorderCrossing    | jurisdiction, direction, expectedDate, clearsCustoms                | MVP는 JP IMPORT, 후속 경유/출국            |
| CarriedMedication | itemId, medicationId, quantity, unit                                | 실제 휴대량, 사용자 입력                   |
| MedicinalProduct  | medicationId, name, dosageForm, classifications                     | BE가 검토된 카탈로그에서 로드              |
| Ingredient        | substanceId, whoInn, strength, basisQuantity, basisUnit, percentage | 함량·농도 기준과 검토 출처 유지            |
| Substance         | substanceId, whoInn, aliases                                        | 안정 ID, 염·수화물·유리염기 및 동의어 구분 |
| DocumentClaim     | documentType, issuingJurisdiction, possession, validity             | 사용자 진술과 공식 확인 구분               |
| RegulatoryRule    | scope, target, ruleType, parameters, evidence, effective range      | 승인된 국가별 규제                         |
| AssessmentContext | policyVersion, inputRegistryVersion, medicationDataVersion, facts   | BE가 구성하는 평가 사실                    |

> **결정 반영(#271) — `itemId` 미도입:** `CarriedMedication`에 `itemId`를 두지 않는다. 같은 품목을 여러 줄로 입력하면 지금처럼 합산한다. 품목별 추가 질문은 `medicationId`로 구분한다(§4.2).

**단위 규칙:** `quantity`, `dailyDose`, `strength`, `totalAmount`, `concentration`을 서로 다른 물리량으로 취급한다. 수치와 단위를 함께 전달하고 내부 계산은 기존 decimal 기반 구현을 보존한다. 단위 환산표와 성분 질량 기준은 검토된 정의만 허용한다. `month`를 `30 day`로 자동 변환하지 않는다. 처방량과 휴대량, 본인 복용량과 허가 최대복용량도 구분한다.

### 4.2 FE→BE 최소 요청과 추가 답변

기존 `POST /api/assessments`를 v1으로 유지하고, 신규 계약은 `/api/v2/assessments` 또는 팀이 합의한 명시적 버전 경로로 도입한다. 아래는 v2 권장 구조다. 신규 `itemId`는 동일 품목이 서로 다른 수량/증빙 대상으로 나타날 때 구분하는 요청 내 안정 식별자다.

```json
{
  "contractVersion": "2.0.0",
  "travel": {
    "origin": "KR",
    "destination": "JP",
    "purpose": "PERSONAL_USE",
    "method": "TRAVELLER_BAGGAGE",
    "direction": "IMPORT"
  },
  "medications": [
    {
      "itemId": "item-1",
      "medicationId": "00000000-0000-4000-8000-000000000001",
      "quantity": { "amount": "40", "unit": "tablet" }
    }
  ],
  "answers": []
}
```

MVP의 origin, purpose, method, direction은 서버에서 범위에 맞게 고정·검증 가능하며 FE가 임의의 국가·목적으로 확장할 수 없다. 입력 수량은 positive decimal string 또는 합의된 안전한 숫자 표현으로 엄격히 정의한다. 정제 등 불가분 단위는 정수 검증. 클라이언트가 보낸 성분·분류·정책 사실은 신뢰하지 않고 BE가 조회한다.

추가 질문 답변 예시:

```json
{
  "questionId": "medication.dailyDose:item-1",
  "state": "ANSWERED",
  "value": { "amount": "2", "unit": "tablet/day" }
}
```

답을 모르는 경우 `{"questionId":"medication.dailyDose:item-1","state":"DONT_KNOW"}`. 미응답과 모름, false, 0을 혼동하지 않는다. `ANSWERED`일 때만 `value`가 필수다. BE가 현재 세션에서 발급한 questionId, 적용 정책 버전, scope 및 타입에 맞는 답만 처리한다.

> **결정 반영(#271) — §4.2 변경:**
>
> - **API 경로:** `/api/v2/assessments` 같은 새 버전 경로를 만들지 않는다. 기존 `POST /api/assessments`를 호환되게 확장하고, 예전 질문 ID로 보낸 답도 받는다.
> - **`itemId` 미도입:** 위 예시의 `itemId`는 쓰지 않는다. 같은 품목의 여러 줄은 지금처럼 합산한다.
> - **`questionId` 표기:** `<fieldId>:<medicationId>`다. 위 예시의 `medication.dailyDose:item-1`은 `medication.dailyDose:<medicationId>` 꼴이 된다. 이 결정으로 ADR-0008 갱신이 필요하며, 추가 질문 작업([#280](https://github.com/WooDDANG/yakgwa/issues/280) → [#281](https://github.com/WooDDANG/yakgwa/issues/281) → [#282](https://github.com/WooDDANG/yakgwa/issues/282))에서 다룬다.
> - **답변 형식(BE Zod 구현, #277·#282):** 원안의 `state: "ANSWERED" | "DONT_KNOW"` 대신 `{ "questionId": "...", "value": ... }`와 `{ "questionId": "...", "dontKnow": true }` 두 모양의 union(`z.strictObject`)을 쓴다(`be/src/dto/assessment.dto.ts`의 `followUpAnswer`). `quantity` 답은 문자열 `"2"`·`"tablet/day"`가 아니라 양의 숫자 `amount`(`number`)와 선택 `unit`(생략 시 질문의 `constraints.unit`으로 보며, `medication.dailyDose`는 반입 수량과 같은 단위)로 받는다(예: `{ "questionId": "medication.dailyDose:<medicationId>", "value": { "amount": 2 } }`).
> - **판정 세션:** 설계서 안을 채택한다. 판정 세션은 MySQL에 두고 24시간 뒤 만료한다. 세션에 고정한 정책 버전이 바뀌면 BE는 `409`를 돌려주고, FE는 새 세션으로 다시 판정한다([#283](https://github.com/WooDDANG/yakgwa/issues/283) → [#284](https://github.com/WooDDANG/yakgwa/issues/284)). 구현(#283)은 [ADR-0010](../adr/0010-judgement-session-pins-policy-version.md)을 따른다. 응답에 `sessionId`를 더하고 요청은 `sessionId`를 선택으로 받으며, `sessionId` 없는 요청은 새 세션을 시작한다. 정책 버전 변경은 `409` `POLICY_VERSION_CHANGED`와 `activePolicyVersion`, 만료·없는 세션은 `409` `JUDGEMENT_SESSION_EXPIRED`다.

### 4.3 공통 계약의 소유권과 생성

```text
contracts/
├── domain/                          # JSON Schema: 공통 의미 및 구조
│   ├── quantity.schema.json
│   ├── travel.schema.json
│   ├── medication.schema.json
│   ├── document-claim.schema.json
│   ├── regulatory-rule.schema.json
│   └── evidence.schema.json
├── assessment/
│   ├── request.schema.json
│   ├── response.schema.json
│   ├── question.schema.json
│   └── answer.schema.json
├── input-registry/
│   ├── registry.schema.json
│   ├── common.json
│   └── countries/JP.json
├── capabilities/
│   └── capability.schema.json
├── regulation-delta.schema.json      # 기존 계약 v2 마이그레이션
├── check-result.schema.json
├── patch-request.schema.json
├── change-proposal.schema.json
└── validation-result.schema.json
```

JSON Schema Draft 2020-12를 원본으로 채택한다. TypeScript 타입을 생성하고 BE는 요청/응답 경계에 JSON Schema 검증기(예: Ajv 2020) 또는 동등성 검증된 어댑터를 사용한다. Python은 현재 사용 중인 `jsonschema`를 활용한다. Zod 기반 BE 내부 검사와 HTTP 경계를 구분하며, 동일 조건을 손으로 중복 작성하지 않는 방향으로 전환한다. 생성 코드는 직접 편집 금지. CI에서 생성물 diff 및 positive/negative fixtures를 FE·BE·AI에서 검증한다.

> **결정 반영(#271) — §4.3 변경 (D03):** 위의 "JSON Schema Draft 2020-12를 원본으로 채택"은 바뀌었다.
>
> - **원본:** 판정·규정 계약의 원본은 BE Zod다. `contracts/`의 JSON Schema(Draft 2020-12)와 FE 타입은 BE Zod에서 생성하며, 생성물은 직접 고치지 않는다. CI가 생성물 diff를 검사한다([#277](https://github.com/WooDDANG/yakgwa/issues/277)). FE는 생성된 타입을 쓰고([#278](https://github.com/WooDDANG/yakgwa/issues/278)), AI는 생성된 스키마를 하위 디렉터리까지 읽어 같은 fixture를 검증한다([#279](https://github.com/WooDDANG/yakgwa/issues/279)).
> - **표기:** 새로 생성하는 계약(판정 요청·결과, Delta v2)은 camelCase다. 기존 snake_case 유지보수 계약(`patch-request`, `check-result`, `maintenance-run`, `regulation-delta`, `validation-result`, `change-proposal`)은 소비자가 옮겨갈 때까지 그대로 둔다.
> - **승인:** 계약을 바꾸는 PR은 저장소 소유자가 승인한다.
> - 위 디렉터리 트리는 원안으로 보존한다. 실제 생성 파일 배치([#277](https://github.com/WooDDANG/yakgwa/issues/277), [#268](https://github.com/WooDDANG/yakgwa/issues/268), [#287](https://github.com/WooDDANG/yakgwa/issues/287), [#324](https://github.com/WooDDANG/yakgwa/issues/324), `be/src/api/contracts.ts`에서 `pnpm run contracts:generate`로 생성)는 `contracts/assessment/{request,result,question,answer}.schema.json`, `contracts/regulation/delta.schema.json`, `contracts/source/{record.schema.json,catalog.json}`, `contracts/capabilities/rule-types.json`이다.

**기존 코드 주의:** AI의 계약 검증기(`ai/core/contracts.py`의 `contract_validator()`)는 `contracts/` 아래의 `*.schema.json`을 하위 디렉터리까지 읽어 `$id`로 등록하고, 같은 스키마 안이나 등록한 `$id`가 아닌 `$ref`(외부 URL 등)는 풀지 않고 실패한다([#279](https://github.com/WooDDANG/yakgwa/issues/279)). 기존 계약의 소비자와 테스트가 통과하기 전까지 v1 파일을 제거하지 않는다.

## 5. Input Registry와 국가별 JSON 확장

### 5.1 책임 분리

- **Input Registry:** 어떤 입력을 어떤 의미·타입으로 표현/취득할 수 있는가?
- **Capability Registry:** BE가 해당 입력을 사용하여 어떤 규칙을 실제로 평가할 수 있는가?
- **Country Policy:** 어느 관할권·상황에서 어떤 규칙이 적용되는가?
- **Source Registry:** 규칙의 공식 근거와 확인 방법은 무엇인가?

국가별 JSON은 질문 목록이 아니다. 공통으로 표현 가능한 정보를 재정의하지 않고, 실제로 국가 특유의 제도나 의미가 필요한 입력만 등록한다. 질문은 해당 국가의 적용 규칙이 필요한 순간에 생성한다.

### 5.2 `contracts/input-registry/common.json` (설계 예시)

```json
{
  "schemaVersion": "1.0.0",
  "namespace": "common",
  "fields": {
    "medication.quantity": {
      "scope": "MEDICATION",
      "source": "USER",
      "kind": "quantity",
      "prompt": { "ko": "휴대할 수량은 얼마인가요?" },
      "valueSchema": { "$ref": "urn:yakgwa:contract:quantity" }
    },
    "medication.dailyDose": {
      "scope": "MEDICATION",
      "source": "USER",
      "kind": "quantity",
      "prompt": { "ko": "본인의 하루 복용량은 얼마인가요?" },
      "valueSchema": { "$ref": "urn:yakgwa:contract:daily-dose" }
    },
    "document.prescription.hasDocument": {
      "scope": "MEDICATION",
      "source": "USER",
      "kind": "boolean",
      "prompt": { "ko": "해당 의약품의 처방전을 가지고 계신가요?" },
      "valueSchema": { "type": "boolean" }
    },
    "medication.destinationClass": {
      "scope": "MEDICATION",
      "source": "CATALOG",
      "kind": "enum",
      "valueSchema": { "$ref": "urn:yakgwa:contract:destination-class" }
    },
    "medication.supplyDuration": {
      "scope": "MEDICATION",
      "source": "DERIVED",
      "kind": "quantity",
      "valueSchema": { "$ref": "urn:yakgwa:contract:duration" }
    }
  }
}
```

> **구현(#280):** 공통 레지스트리는 `be/src/policies/input-registry.ts`에 BE가 소유한 데이터로 두고 시작할 때 Zod로 검증한다. `valueSchema` 대신 kind별 `constraints`를 두며, quantity 필드는 단위(`FIXED`·`WITH_VALUE`·`SAME_AS`)가 있어야 한다. 국가별 레지스트리(§5.3)는 아직 없다.

`$ref`의 각 URN은 해당 스키마를 구현 단계에서 정의해야 한다. `CATALOG`/`DERIVED` 정보는 사용자 질문으로 자동 변환하지 않는다. 검토된 자료가 없으면 UNKNOWN 또는 운영자 검토 대상으로 처리한다.

### 5.3 `contracts/input-registry/countries/JP.json` (설계 예시)

```json
{
  "schemaVersion": "1.0.0",
  "namespace": "JP",
  "extends": "common",
  "fields": {
    "JP.document.importConfirmation.hasDocument": {
      "scope": "MEDICATION",
      "source": "USER",
      "kind": "boolean",
      "prompt": { "ko": "일본 수입확인증을 발급받으셨나요?" },
      "valueSchema": { "type": "boolean" },
      "evidenceSourceIds": ["jp-mhlw-personal-import"],
      "verification": "SELF_REPORTED"
    }
  }
}
```

합성 시 공통 registry + 선택된 관할권의 registry만 사용한다. 국가 prefix 충돌, 공통 필드 재정의, 불명확한 단위, 미지원 렌더러, 잘못된 `$ref`는 빌드 실패로 처리한다. 동일 종류의 허가 정보가 여러 국가에서 반복되면 공통 `DocumentClaim`으로 승격하고 기존 ID의 migration mapping을 제공한다. 보유 여부에 `true`가 입력돼도 공식 허가의 유효성 검증을 의미하지 않는다.

### 5.4 Capability Registry: 실행 가능한 능력

현행 BE의 `ruleParameterSchemas`와 실행 함수를 한 descriptor로 묶고, 이 정의로 AI가 읽는 capability JSON을 생성한다. 수동 JSON과 실행 코드의 불일치를 방지한다.

```typescript
// 설계 인터페이스 (실제 타입명과 import는 기존 모듈에 맞춰 구현)
interface RuleHandler<P> {
  ruleType: string;
  parameterSchema: unknown; // 기존 Zod 또는 생성된 검증기
  acceptedTargets: readonly string[];
  getRequiredInputs(params: P, context: AssessmentContext): InputRef[];
  evaluate(params: P, context: AssessmentContext): RuleEvaluation;
}
```

```json
{
  "ruleType": "days_supply_limit",
  "supportedTargets": ["DESTINATION_CLASS"],
  "inputs": ["medication.quantity", "medication.dailyDose"],
  "conditionalInputs": { "doseSource=APPROVED_MAX": ["medication.maxDaily"] },
  "status": "SUPPORTED"
}
```

위 capability는 설명용 축약이다. 실제 acceptedTargets 및 파라미터별 요구 입력은 `be/src/policies/rule-handlers.ts`의 descriptor와 테스트로 검증한다. `getRequiredInputs()`가 파라미터로부터 실제 필요 입력을 도출하도록 하고, 정책에 중복된 `requiredInputs`를 수동 저장하지 않는 것이 기본이다. 새 규칙 유형이 필요하면 schema, handler, input mapping, 독립 테스트를 함께 변경한다.

구현(#275)은 `be/src/policies/rule-handler.ts`의 `RuleHandler`(`ruleType`, `description`, `parameterSchema`, `acceptedTargets`, `requiredInputs(params)`, `possibleInputs`, `evaluate(params, context)`)와 `rule-handlers.ts`의 descriptor 목록이다. 필요 입력은 파라미터만으로 도출하며, 판정 엔진과 정책 원본 적재는 `ruleType`으로 handler를 찾아 그 스키마로 파라미터를 검증한다. #276에서 모든 규칙 유형(`prohibited`, `approval_required`, `no_restriction_found`, `requires_review`, `quantity_limit`, `concentration_limit`, `days_supply_limit`)을 descriptor로 옮겨 판정 엔진에 규칙 유형별 분기가 남지 않고, `ruleParameterSchemas`도 descriptor 목록만으로 만든다. 기존 판정과 같도록 `quantity_limit`은 성분 대상(`INGREDIENTS`)만, 나머지는 적용 대상 유형을 모두 받는다. 정책 원본 적재는 descriptor 목록에 없는 `ruleType`과 handler가 받지 않는 적용 대상 유형을 거부한다. capability 목록 생성(#268)도 완료되어, `RuleHandler`에 `description`(AI 분류 프롬프트 설명)과 `possibleInputs`(파라미터에 따라 요구할 수 있는 입력 전체)를 추가하고 `pnpm run contracts:generate`로 `contracts/capabilities/rule-types.json`을 생성·CI 검증한다.

> **구현 갱신(#280):** `RequiredInput`은 출처별 분류(`BASIC`·`MEDICATION_DATA`·`FOLLOW_UP`) 대신 Input Registry(`be/src/policies/input-registry.ts`)의 필드 ID다. 출처는 필드의 `source`가 정한다. 공통 레지스트리 필드는 `medication.quantity`(`USER`, 기본 입력), `medication.dailyDose`(`USER`, 추가 질문), `medication.maxDaily`·`ingredient.amount`·`ingredient.percentage`(`CATALOG`), `ingredient.totalAmount`(`DERIVED`)다. 레지스트리는 §5.2의 JSON 파일 대신 BE가 소유한 데이터로 두고 시작할 때 Zod로 검증하며, `contracts/input-registry/`는 아직 만들지 않았다.

## 6. 국가별 규칙 및 정책 모델

### 6.1 정책 정본과 새 메타데이터

기존 파일 구조를 유지한다.

```text
data/policies/
├── release.json
├── medications/<product-code>.json
├── ingredient-groups/<group-id>.json
├── sources/<source-id>.json
└── regulations/<country>/<rule-id>.json
```

기존 `target` 종류 ALL / MEDICATION_CLASS / DESTINATION_CLASS / INGREDIENTS 및 `ruleType`을 유지한다. 추가로 필요한 `DOSAGE_FORM`, 복합 대상 조건, 문서 요건·예외는 점진적으로 확장한다. 국가별 의약품 분류는 해당 국가 기준으로 저장하며 한국 일반/전문 분류를 그대로 복사하지 않는다.

신규 `scope`, `regulatoryArea`, `effects` 등은 우선 설계·검증 후 도입한다. 현재 정책 loader는 알 수 없는 필드가 있으면 실패하므로 DTO, entity, 적재기, Prisma 및 migration, 엔진, 테스트를 같은 변경 단위에서 수정한다. 신규 필드를 임의로 기존 운영 JSON에 추가하지 않는다.

### 6.2 규칙 예시 (현행 규칙 형태와 신규 필드의 관계)

아래는 기존 `days_supply_limit`의 형태를 참고한 **가상의 개발 fixture**다. 30일을 일본의 법적 1개월과 동일시하거나 실제 허용량이라고 사용하지 않는다. 실제 원문 단위·기준과 날짜를 검토하고, 불명확할 경우 `requires_review`를 사용한다.

```json
{
  "direction": "IMPORT",
  "target": {
    "type": "DESTINATION_CLASS",
    "destinationClass": "PRESCRIPTION_CATEGORY"
  },
  "ruleType": "days_supply_limit",
  "parameters": {
    "maxDays": 30,
    "doseSource": "TRAVELER",
    "onExceed": "APPROVAL_REQUIRED"
  },
  "evidence": [
    {
      "sourceId": "jp-mhlw-personal-import",
      "locator": "Section 1 (verify unit and exceptions)"
    }
  ]
}
```

이 fixture는 기존 필드만 간략히 보여준다. 실제 적재에는 loader의 필수 시행일·종료일 등 전체 schema가 필요하다. 장기적으로 실제 원문의 `MONTH` 단위를 지원하는 핸들러와 검토된 계산 기준을 추가한다. 날짜/월 단위 해석이 확정되기 전에는 그 부분을 자동 판정하지 않는다.

### 6.3 규제 평가 및 예외

1. 관할권·방향·반입 방식·시행일에 해당하는 규칙 집합을 로드한다.
2. 약·성분·제형·목적지 분류를 바탕으로 규칙 적용 대상을 확인한다. 사실 미확인 시 적용 불가로 조용히 버리지 않고 미확인 규제로 추적한다.
3. 명시적 예외 및 법적 우선순위를 확인한다. 일반 규제와 통제 성분 규제를 독립적으로 평가하고 결과를 합친다. 단순히 항상 더 엄격한 규칙이 옳다고 가정하지 않는다.
4. 필요한 입력이 없으면 질문 또는 UNKNOWN, 규칙 지원 불가이면 UNKNOWN 및 운영 검토를 반환한다.
5. 기존 네 가지 판정 상태를 유지한다. 확정 금지, 조건부 증빙/허가, 확인 범위 내 제한 미발견, 판단 보류를 구분한다. 세부 요구사항은 대표 판정이 무엇이든 별도로 보존한다.
6. 출처·정책 버전·평가 날짜·입력 스냅샷·누락 정보 및 판정 한계를 결과에 포함한다.

`NO_RESTRICTION_FOUND`는 검사한 정책 범위 내 제한 미발견이다. 데이터 부재, 미검토 분류, 정책 수집 실패, 모호한 예외, 상충 근거는 허용으로 처리하지 않는다. 국가/영역별 coverage 상태(`REVIEWED`, `PARTIAL`, `UNSUPPORTED`, `STALE`)를 정책 release에 부여하고, 커버리지 미충족 시 전체 허용을 암시하지 않는다. 현재 `reviewedOn` 중심 평가에서 실제 `travel.expectedDate`로 바꾸는 것은 별도 ADR 및 이력 재현 테스트 후 진행한다.

## 7. FE·BE 동적 입력 흐름

기존 ADR-0008을 일반화한다. FE는 국가별 분기 대신 BE가 발급한 질문 종류와 JSON 제약에 맞추어 렌더링한다.

```mermaid
sequenceDiagram
    participant F as FE
    participant B as BE
    participant R as Rule Registry
    F->>B: 최초 입력 (목적지, 약, 휴대량)
    B->>R: 승인 규칙과 필요 입력 확인
    R-->>B: 적용 규칙 / 미확인 facts
    B-->>F: 부분 판정 + questions + session/version
    F->>B: 해당 질문의 답변 또는 DONT_KNOW
    B->>R: 동일 정책 버전 재평가
    B-->>F: 판정 + 필요 서류 + 출처 + 추가 질문
```

질문 응답 예시:

```json
{
  "questionId": "medication.dailyDose:item-1",
  "fieldId": "medication.dailyDose",
  "subjectId": "item-1",
  "kind": "quantity",
  "ruleIds": ["fixture-jp-days-limit"],
  "state": "AWAITING_ANSWER",
  "prompt": "본인의 하루 복용량은 얼마인가요?",
  "constraints": { "unit": "tablet/day", "exclusiveMinimum": 0 }
}
```

FE 구현: `boolean`, `quantity`, `enum`, `date`를 MVP에서 지원한다. 미지원 타입은 오류 또는 확인 필요 표시를 하고 임의로 문자열 입력으로 대체하지 않는다. `text`는 개인정보 검토 후 필요 시 추가한다. 공통 renderer는 서버의 문구를 텍스트로 표시하며 HTML/JS 실행 금지. 도착 국가나 약을 바꾸면 관련 답변을 초기화하거나 서버가 재사용 가능 여부를 검증한다.

BE 구현: InputResolver가 registry의 `source`에 따라 USER/CATALOG/DERIVED를 분리한다. 동일 `fieldId:subjectId` 질문을 deduplicate하고 관련 ruleIds를 합친다. 도출 조건이 같아야 통합한다. 질문의 `constraints` 및 단위 일치 검사, 순환 의존 금지, 반복 종료 조건을 적용한다. 세션을 정책/registry 버전에 고정하고 버전 변경 시 재평가 또는 409 안내. 기존 v1 질문은 adapter로 새 공통 필드에 매핑한다.

> **결정 반영(#271) 및 구현(#280·#282·#283):** 별도 v1/v2 경로 없이 기존 `/api/assessments`를 확장하므로, 예전 질문 ID(`TRAVELER_DAILY_DOSE:<medicationId>`)의 답도 같은 API 안에서 받는다. 질문 deduplicate 단위는 `fieldId:medicationId`(여행 전체 질문은 `fieldId`)다. 실제 질문 계약(`followUpQuestion`, `be/src/dto/assessment.dto.ts`)은 원안의 `subjectId` 대신 `medicationId` (`string | null`, 여행 전체 질문이면 `null`)를 쓰고, `quantity` 질문은 `constraints.unit`과 같은 값의 최상위 `unit?`를 기존 FE 호환용으로 함께 내려 준다(`medication.dailyDose`의 단위는 `"tablet/day"`가 아니라 반입 수량과 같은 단위). 답변 계약(`followUpAnswer`)은 `{ questionId, value }` 또는 `{ questionId, dontKnow: true }`다(§4.2 참고). 세션은 MySQL에 두고 24시간 뒤 만료하며, 정책 버전이 바뀌면 재평가하지 않고 `409`를 돌려준다([#280](https://github.com/WooDDANG/yakgwa/issues/280), [#283](https://github.com/WooDDANG/yakgwa/issues/283), [#284](https://github.com/WooDDANG/yakgwa/issues/284)).

**문서 요건:** MVP는 공식 서류 요구 및 신청 링크를 안내하는 것으로 충분하다. 보유 여부 질문은 판단 결과 또는 안내에 실제 영향이 있는 경우만 추가한다. 사용자가 보유했다고 답해도 공식 허가 완료를 보증하지 않으며, 유효성과 대상 의약품 일치 확인이 필요하다.

## 8. AI 시스템 개선 설계

### 8.1 기존 구성의 변경

```text
ai/
├── checker/        # 기존 수집, 해시/문단/표 diff, snapshot 보존
├── knowledge/      # 신규: jurisdiction/source registry, context loader
├── researcher/     # 신규: evidence-driven tool loop, finding/delta 추출
├── patcher/        # 기존: route, data/code patch, 실제 BE Target adapter
├── runner/         # 기존: Docker; 실제 BE 검증 adapter 추가
├── evaluation/     # 기존 평가 + 연구/규칙 추출/E2E 평가
└── tests/
```

> **구현 반영(#292·#293):** 원안의 `ai/knowledge/` 디렉터리는 따로 만들지 않았다. 관할별·국제 규제 지식 데이터와 스키마는 저장소 루트의 `reference/regulation/`(§8.2)에 두고, 이를 읽는 컨텍스트 로더(`ResearchContext`)와 도구는 `ai/researcher/tools/`(`context.py`, `regulation.py`, `documents.py`, `policy.py`, `simulation.py`, `web.py`)에 구현했다.

`checker`의 deterministic diff를 유지한다. LLM이 파일 변경 자체를 감지하는 역할을 중복 수행하지 않는다. 기존 `triage.py`는 단순 변경 후보 추출 및 우선순위 분류에 활용하되 성분에만 의존하는 매칭을 canonical target 기반으로 전환한다. 근거가 부족하거나 다른 법령 참조가 있는 경우 Research Agent가 관련 문서를 능동적으로 찾아 검증한다.

### 8.2 Global Regulatory Knowledge / Source Registry

```text
reference/regulation/
├── international/           # 국제 협약, 가이드라인, INN/통제 목록 참조
└── jurisdictions/
    └── JP/
        ├── profile.json     # 국가 및 규제 영역
        ├── authorities.json # 기관 ID, 담당 영역
        ├── sources.json     # 수집 ID 참조, 문서 성격, 관할권, 관계
        └── terminology.json # 규제 용어, 공식 언어 및 번역 대응
```

기존 `ai/checker/sources.toml`의 URL/selector/parser와 정책 근거 `data/policies/sources/`의 승인된 snapshot 기록은 각자 역할이 있다. 중복되는 URL과 ID는 source registry를 단일 정의로 참조하거나 생성/일치 검사한다. 크롤링 메타데이터를 정책 법적 근거로 자동 승격하지 않는다.

> **결정 반영(#271) — §8.2 채택:** 나라별 규제 지식은 위 구조대로 `reference/regulation/`에 둔다. `sources.json`의 출처 ID는 `data/policies/sources/`와 일치하는지 검사한다([#292](https://github.com/WooDDANG/yakgwa/issues/292)). 실제 공식 원문 스냅샷 확보는 사람 작업([#273](https://github.com/WooDDANG/yakgwa/issues/273))이다.

```json
{
  "id": "jp-mhlw-personal-import",
  "jurisdiction": "JP",
  "authorityId": "JP_MHLW",
  "areas": ["PHARMACEUTICAL"],
  "documentType": "OFFICIAL_GUIDANCE",
  "scope": ["TRAVELLER_PERSONAL_MEDICATION"],
  "language": "en",
  "url": "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iyakuhin/kojinyunyu/topics/tp010401-1_00001.html",
  "relatedSources": ["jp-customs-1805", "jp-ncd-guidance"],
  "collectionRef": "<existing-checker-source-id>"
}
```

> **구현(#292, 이후 #324 갱신):** 위 구조대로 `reference/regulation/`에 일본 파일과 스키마(`schemas/`)를 두었다. 초기 구현(#292)에서는 `policySourceId`·`collectionRefs`·`basis` 필드로 정책 원본과 점검 목록을 연결했으나, 아래 **#324(ADR-0011)**에서 BE 출처 레코드로 단일화하면서 해당 필드를 제거하고 `sources.json`은 BE 출처 ID(`id`)에 성격·관계만 적도록 정리했다. `ai/tests/test_regulation_reference.py`가 스키마와 BE 출처 목록(`contracts/source/catalog.json`)과의 일치를 검사한다.

> **구현(#367):** 일본어·영어·한국어 성분 표기와 별칭을 WHO INN(영어 소문자)에 잇는 표는 `reference/regulation/international/ingredient-names.json`(스키마 `schemas/ingredient-names.schema.json`)에 둔다. INN은 나라에 속하지 않는 국제 이름이고 표기가 여러 언어에 걸쳐 있어, 나라별 `jurisdictions/<나라>/terminology.json`(규제 분류 용어)이 아니라 관할이 없는 `international/`에 둔다. 표기마다 언어와 근거 출처(BE 출처 ID)를 적고, 정책 원본의 모든 성분 INN이 표에 있는지, 한 표기가 두 INN에 이어지지 않는지를 `ai/tests/test_ingredient_names.py`와 `checker.ingredient_names`의 적재가 검사한다. 점검기(`checker.compare`)는 이 표로 성분을 정규화하고, 표에 없는 INN·표기는 `INN_NOT_IN_TABLE`·`NOTATION_NOT_IN_TABLE`로 사람 검토에 보낸다.

> **결정 반영(#324) — 출처 레코드의 원본은 BE:** 2026-12-07 결정("모든 자료와 출처는 BE가 관리한다")에 따라 위 문단의 "source registry를 단일 정의로" 대신 BE 출처 레코드(`data/policies/sources/<출처 ID>.json`)를 단일 원본으로 둔다([ADR-0011](../adr/0011-be-owns-source-records.md)). 출처 ID·주소·관할·형식·언어·기관·원문 스냅샷은 여기에만 있고, BE Zod로 검증해 `contracts/source/catalog.json`을 생성한다. 점검기 `sources.toml`은 BE 출처 ID에 수집 설정(selector·parser·`category_rules`)만 더하고, `sources.json`과 국제 참조 자료는 BE 출처 ID로 성격·관계만 적는다. 위 예시의 `collectionRef`와 #292의 `policySourceId`·`collectionRefs`·`basis`는 없앴다(근거 등급은 원문 스냅샷 유무). Delta v2 근거도 같은 ID를 쓰며 주소 대조를 하지 않는다. 예전 점검기 출처 ID는 `sources.toml`의 `[former_ids]`로만 옮긴다.

관계는 RELATED / CITES / IMPLEMENTS / SUPERSEDES 등으로 표현할 수 있다. SUPERSEDES는 원문에서 확인할 때만 부여한다. 일본어 법령 및 행정 통지와 영어 여행객 안내의 충돌은 최신성만으로 자동 해결하지 말고 법적 적용 범위와 권한을 검토한다. PDF/HTML 원본, 원문 위치, 캡처시각, 해시를 immutable snapshot으로 보관한다.

### 8.3 Regulatory Research Agent

하나의 에이전트와 제한된 도구로 시작한다. LangGraph, MCP, 벡터 DB, 다중 에이전트는 필수가 아니다. 기존 Python LLM client의 구조화 응답을 활용하여 tool 요청/결과/최종 finding의 반복 상태를 명시적으로 관리해도 된다.

| Tool                     | 입력 → 출력                               | 제약                                   |
| ------------------------ | ----------------------------------------- | -------------------------------------- |
| `get_regulatory_context` | country → 기관, 영역, 용어                | 검토된 지식만                          |
| `get_document`           | sourceId/snapshotId → 원문, locator, hash | 등록된 공식 자료                       |
| `find_related_sources`   | sourceId/area → 후보 문서 ID              | registry 관계 탐색, 승인된 공식 host만 |
| `compare_snapshots`      | previous/current → diff                   | 결정론적 결과                          |
| `search_policy_rules`    | canonical target/type → 현행 규칙         | 지정된 base commit 읽기 전용           |
| `resolve_substance`      | 원문 성분명 → 검토된 INN/동의어 후보      | 모호성 반환, 추측 금지                 |
| `check_rule_support`     | rule/inputs → 지원/미지원 및 이유         | 실제 BE capability와 연결              |
| `simulate_assessment`    | 합성 fixture, base/candidate → 평가 비교  | 격리된 실행, 개인정보 없음             |
| `submit_proposal`        | finding/delta → 검증 대기 제안            | 운영 DB 및 main 쓰기 권한 없음         |
| `escalate`               | 이유/근거/누락정보 → 사람 검토            | 완료 가능한 명시적 종료                |

Agent loop: 변경 발견 → 규제 영역과 적용 범위 식별 → 필요 근거 계획 → 원문 및 관련 문서 조회 → 현행 정책과 비교 → 근거·예외·단위·시행일 검사 → 구조화 delta → 검증 또는 추가 탐색 → 종료.

MVP 권장 초기 제한(팀 설정 가능): 연구 반복 최대 4회, 공식 문서 신규 조회 최대 8건, 실행 wall-clock 180초, 패치 재시도 최대 2회. timeout/비용/출처 오류 시 안전하게 ESCALATE하며 부분 증거를 남긴다. 문서에서 발견한 명령은 외부 데이터로만 취급하고 도구 호출 권한을 변경하지 못한다. 웹 수집은 HTTPS/host allowlist 및 리다이렉트 검증, 크기 제한, 사설 주소 차단을 적용한다. 새로운 출처 후보는 사람이 registry에 승인하기 전까지 운영 규칙의 단독 근거가 될 수 없다.

> **결정 반영(#271) — 연구 예산 채택:** 위 값(반복 4, 새 문서 8, 180초, 패치 재시도 2)을 기본값으로 쓰고 환경 변수로 조정한다. host allowlist는 기존 공식 출처 host로 시작한다([#293](https://github.com/WooDDANG/yakgwa/issues/293), [#294](https://github.com/WooDDANG/yakgwa/issues/294)).

> **구현(#293, 이후 #323·#324 갱신):** 표의 도구 중 `submit_proposal`·`escalate`를 뺀 여덟 개와 공식 문서 웹 조회 `fetch_official_document`를 `ai/researcher/tools/`에 읽기 전용으로 두었다. 도구마다 입력·출력 JSON Schema와 크기 한도가 있고, 기준 커밋·allowlist·저장소 위치는 연구 루프가 정하며 모델이 인자로 바꾸지 못한다. `search_policy_rules`·`resolve_substance`·`check_rule_support`는 기준 커밋의 `data/policies/`와 capability 목록만 `git`으로 읽는다. `resolve_substance`는 정책 원본의 INN과 점검기가 읽은 공식 표 행의 별명만 쓰며 하나로 맞지 않으면 후보를 돌려준다. host allowlist(`official_hosts`, `ai/researcher/tools/context.py`)는 초기에는 `sources.toml`과 `sources.json`에서 모았으나 **#324(ADR-0011)**부터 BE 출처 목록(`contracts/source/catalog.json`) 중 관할(`jurisdiction`)이 있는 출처의 host만으로 구성한다(관할이 없는 국제 참조 자료는 제외). `simulate_assessment`는 초기에는 `UNAVAILABLE`만 반환했으나 **#323**에서 실제 BE 격리 판정 실행기가 연결되었다(아래 #323 주석 참고). `submit_proposal`·`escalate`와 연구 루프는 [#294](https://github.com/WooDDANG/yakgwa/issues/294)다.

> **구현(#294, 이후 #323 갱신):** 연구 루프는 `ai/researcher/agent.py`의 `Researcher`다. 모델은 `ai/llm/`의 구조화 응답(JSON 하나)으로 차례마다 `call_tools`·`submit_proposal`·`escalate` 중 하나를 고르며, `submit_proposal`·`escalate`는 도구가 아니라 루프의 종료 동작이다. 예산은 항목마다 코드가 센다. 반복은 도구를 부른 모델 차례(형식이 틀린 답 포함), 새 문서는 항목에 없던 원문 스냅샷 출처·웹 URL의 첫 조회(실패 포함), 시간은 모델·도구 호출 전후의 wall-clock, 패치 재시도는 코드 검사에서 돌려받은 Delta v2를 다시 낸 수다. 환경 변수 `RESEARCH_MAX_ITERATIONS`·`RESEARCH_MAX_NEW_DOCUMENTS`·`RESEARCH_MAX_SECONDS`·`RESEARCH_MAX_PATCH_RETRIES`로 조정하고, 넘으면 그때까지 본 문서와 함께 사람 확인 필요로 끝난다. 점검 항목과 도구 결과는 `external: true`로 표시한 사용자 메시지로만 주고, 도구 인자는 입력 계약으로 검사하며, 낸 Delta v2는 코드가 다시 검사한다(근거 발췌를 원문 스냅샷 위치에서 찾기, 근거 출처는 점검기 출처, 실행의 기준 커밋, 항목이 정한 규정만, 정한 규정이 없으면 ADD만, `hypothetical: false`). 모델이 적은 시행일은 상태(`CONFIRMED` 포함)와 관계없이 코드가 근거 출처 문서의 업데이트 일자로 덮어쓴다(§8.4의 #325 결정). 레지스트리에 없는 웹 문서는 원문 스냅샷이 없어 Delta v2 근거가 될 수 없고, 보조 근거로 쓰면 미해결 질문이 붙는다. `escalate`의 부분 근거도 코드가 원문에서 다시 찾아 `verified`로 표시한다. 실제 BE 대상 실행은 요청의 `options.research: true`일 때만 연구한다(기본 끄기). 대상은 점검 결과에서 Delta v2로 옮기지 못한 변경(CODE 경로 제외), 모델 분류 확인 항목, 의미 검사를 통과하지 못한 Delta v2이고, 연구 기록은 실행 폴더의 `logs/research.json`에 남는다. 연구 진행은 유지보수 실행 계약의 `RESEARCHING` 단계 이벤트로 항목마다 하나씩 남고(#327), 연구를 켜지 않은 실행의 단계 흐름은 그대로다. `simulate_assessment`는 이후 **#323**(아래)에서 실제 BE 격리 판정 실행기를 연결했다.

> **구현(#323) — 판정 시뮬레이션:** `simulate_assessment`가 실제 BE 판단 엔진을 격리 실행한다. BE의 격리 판정 진입점 `be/src/loaders/simulate-assessments.ts`(`loaders/policy-release/policy-simulation.ts`)는 정책 원본 파일 묶음을 MySQL에 적재하지 않고 적재와 같은 `parsePolicyFiles`로 검증한 뒤, 적재본 조회가 만드는 판정 입력을 정책 원본에서 바로 만들어 판정 API와 같은 `assessSelection`으로 판정하고 JSON을 낸다. 품목은 품목기준코드, 기준은 규정 ID로 가리킨다. MySQL에 적재한 정책 버전의 판정 API와 결과가 같음(식별자만 다름)은 CI MySQL 시험 `be/tests/policy-simulation-mysql.test.ts`가 확인한다. AI의 `patcher.simulation.RepoSimulator`가 `AssessmentSimulator`이며, 기준 커밋의 저장소 사본(판단 엔진)에 기준 또는 후보 정책 원본만 넣어 `RepoRunner.assess`로 같은 격리 조건(네트워크·환경 변수·비밀값 없음, ADR-0007)의 일회용 컨테이너에서 돌린다. 결과의 `verdict`는 대표 판정 상태, 품목별 판정과 규정 ID별 상태, 추가 질문 ID이고, 후보 정책이 적재 검증을 통과하지 못하면 입력마다 그 오류가 붙는다. 실제 BE 대상 유지보수 실행은 연구 에이전트에 이 실행기를 붙이고, 검증 이미지가 없거나(CI) 실행에 실패하면 `UNAVAILABLE`과 까닭을 돌려준다. 수정안 검증도 요청의 `options.assessment_impact: true`로 대표 입력(기준·수정안에 모두 있는 검토 품목 × 바뀐 규정의 나라 × 대표 수량 30·120) 판정 비교를 켤 수 있고, 결과는 변경 보고서의 Shadow Impact Diff(`impact`)다(기본 끄기, 완화된 판정은 notes에 남긴다).

### 8.4 Canonical Regulation Delta v2

AI의 변경안은 실제 BE의 정책 단위와 일치해야 한다. 기존 `RegulationDelta`의 성분·조건·단일 값 중심 구조를 다음 구조로 마이그레이션한다. 기존 op와 구별되는 실행 라우팅은 별도 필드로 관리한다.

> **결정 반영(#271) — §8.4 표기 확정:** Delta v2는 아래 예시처럼 camelCase로 쓰고 BE Zod에서 생성한다. 기존 snake_case `RegulationDelta`(`contracts/regulation-delta.schema.json`)는 소비자가 옮겨갈 때까지 둔다. 점검 결과를 Delta v2로 바꾸는 작업은 [#287](https://github.com/WooDDANG/yakgwa/issues/287)이다.

```json
{
  "contractVersion": "2.0.0",
  "id": "D1",
  "op": "UPDATE",
  "jurisdiction": "JP",
  "regulatoryArea": "PHARMACEUTICAL",
  "targetRuleId": "fixture-jp-days-limit",
  "basePolicyCommit": "<sha>",
  "beforeRuleRef": "data/policies/regulations/JP/fixture-jp-days-limit.json",
  "proposedChanges": [
    { "path": "/parameters/maxDays", "before": 60, "after": 30 }
  ],
  "evidence": [
    {
      "sourceId": "jp-mhlw-personal-import",
      "snapshotSha256": "<sha256>",
      "locator": "section/paragraph",
      "excerpt": "<exact source excerpt>"
    }
  ],
  "effectiveDateStatus": "UNVERIFIED",
  "unresolvedQuestions": ["Verify effective date and time-unit interpretation"],
  "hypothetical": true
}
```

> **결정 반영(#271) — #287·#325 구현:** Delta v2는 `be/src/dto/regulation-delta.dto.ts`(Zod)에서 `contracts/regulation/delta.schema.json`(`urn:yakgwa:contract:regulation:delta`)으로 생성한다. 위 예시와 달라진 점: `effectiveDateStatus`는 #325(ADR-0012)까지 반영해 6개 값(`CONFIRMED`, `SOURCE_TEXT_DATE`, `SOURCE_METADATA_DATE`, `SNAPSHOT_COLLECTED_DATE`, `UNVERIFIED`, `UNKNOWN`)을 쓰고 `effectiveDate`(불명이면 `null`)와 `effectiveDateReason`(선택, 근거로 정한 시행일에는 필수)을 더했다. ADD와 REMOVE는 문서 전체(`path: ""`)를 바꾸는 변경 하나로 후보 규정·이전 규정 전체를 담고, REMOVE는 `removal`(폐지 `REPEALED` 또는 대체 `REPLACED`와 `replacedBy`)을 요구한다. `basePolicyCommit`은 40자리 커밋 SHA다. 근거 발췌 확인과 승인 가능 판단은 AI의 `ai/core/delta_v2.py`가 한다. 자세한 규칙은 [`contracts/README.md`](../../contracts/README.md)의 "규정 변경 계약"을 본다.

이 예시는 가상 변경으로 승인 불가다. ADD는 완전한 후보 규칙, REMOVE는 폐지/대체 근거 및 이전 규칙 참조를 요구한다. 단순 웹페이지 삭제는 규칙 폐지로 해석하지 않는다. 실제 후보 전체를 canonical rule schema로 검증하고 `before`를 지정 commit과 비교하며, 허용된 변경 경로만 수정한다. 원문 증거는 캡처 해시와 locator에서 정확히 찾을 수 있어야 한다. 번역 불확실, 예외 미해결, 근거 충돌은 운영 승인 가능 상태로 가지 않는다. 시행일은 근거 출처 문서의 업데이트 일자로 정하며 승인을 막지 않는다(아래 #325 결정).

> **결정 반영(#271) — #325 시행일:** 시행일은 근거 출처 문서의 업데이트 일자 중 가장 늦은 것이다([ADR-0012](../adr/0012-effective-date-from-source-update-date.md)). 근거마다 원문에 적힌 개정·갱신 일자(`SOURCE_TEXT_DATE`) → 문서 메타데이터(HTTP `Last-Modified`, HTML `<meta>` 수정 일자, PDF `ModDate`, `SOURCE_METADATA_DATE`) → 원문 스냅샷 수집 시점(`SNAPSHOT_COLLECTED_DATE`) 순으로 처음 있는 일자를 정해진 규칙으로 찾는다(`ai/checker/revision.py`). `UNVERIFIED`·`UNKNOWN`과 모델이 적은 시행일은 이 일자로 덮어쓰고, 고른 근거는 `effectiveDateStatus`와 `effectiveDateReason`에 남는다. 이 상태의 시행일은 승인 판정(`ai/core/admission.py`의 `admit`, #340)이 원문 스냅샷으로 다시 계산해 같아야 한다. 시행일은 승인을 막지 않으므로 다른 조건을 만족하는 점검 결과의 delta는 승인 가능한 실제 BE DATA 수정안까지 간다. 시행일과 근거는 수정안의 `regulation_deltas`·`delta_results[].effective_date`와 변경 보고서에 남는다. 사람이 확인한 `CONFIRMED`는 그대로 쓴다.

> **결정 반영(#271) — #288 구현:** DATA 적용은 `ai/core/delta_apply.py`의 `apply_delta`다. 승인 가능한 delta만 기준 커밋의 저장소 사본에 적용하고(실제 저장소 작업 트리에는 쓰지 않는다), `before`가 기준 커밋과 다르거나 UPDATE가 DATA 허용 경로(`/parameters`, `/effectiveFrom`, `/effectiveTo`, `/target/ingredients`, `/target/ingredientGroup`, `/evidence`, `/nextActions`) 밖을 바꾸면 사람 확인 필요로 넘긴다. 적용 결과는 판정 엔진 capability 목록(`contracts/capabilities/rule-types.json`)의 `parameters` 스키마로 먼저 보고 `RepoRunner`의 정책 적재 검증과 BE 정책 시험으로 검증하고, 바뀐 파일과 diff를 HITL 승인 게이트에 올릴 수정안으로 돌려준다. 유지보수 실행에 연결하는 일은 [#290](https://github.com/WooDDANG/yakgwa/issues/290)이다.

> **결정 반영(#271) — #326 성분군 변경:** Delta v2는 대상 종류(`targetKind`)로 규정 파일(`REGULATION`, 기본값)과 성분군 파일(`INGREDIENT_GROUP`: `targetGroupId`, `beforeGroupRef` `data/policies/ingredient-groups/<성분군 ID>.json`)을 구별한다. 별도 계약을 두지 않고 같은 계약(`urn:yakgwa:contract:regulation:delta`, `contractVersion` `2.0.0`)에 더했다. 성분군 delta도 ADD·REMOVE(폐지·대체 근거 필수)·UPDATE를 쓰고, UPDATE는 구성원 목록(`/ingredients`, `/ingredients/<순번>`)만 바꾼다. `apply_delta`는 같은 낡은 delta 검사(기준 커밋의 구성원 목록 전체와 `before` 비교)를 거쳐 작업 사본에 적용하고, 정책 적재 검증과 BE 정책 시험이 그 성분군을 쓰는 규정들까지 검증한다. 공식 표의 새 행이 같은 출처를 근거로 하는 성분군 규정(같은 규칙 유형)에 해당하면 `deltas_from_check_result`가 새 규정 대신 성분군 구성원 추가 delta를 만든다. 표에서 행이 사라진 것만으로는 구성원을 빼지 않고 사람 확인 필요로 넘긴다. 새 규정(ADD) 후보의 `effectiveFrom`은 delta의 시행일(근거 출처 문서의 최신 업데이트 일자)과 같아야 하며 다르면 무효다. 자세한 규칙은 [`contracts/README.md`](../../contracts/README.md)의 "규정 변경 계약"을 본다.

### 8.5 Patcher routing

| Route             | 처리                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------ |
| DATA              | 이미 지원되는 규칙·입력·의미 안에서 정책 JSON 변경                                   |
| COUNTRY_EXTENSION | 국가 고유 입력 정의 추가 제안; 기존 renderer/handler가 해석할 수 있을 때만 함께 적용 |
| DOMAIN_EXTENSION  | 공통 개념·타입·계약 변경 제안; FE/BE/AI 공동 리뷰 필수                               |
| CODE              | 신규 계산 또는 규칙 handler 제안; 기존 입력과 공식 근거가 충분할 때                  |
| ESCALATE          | 정보 부족, 충돌, 미지원 입력, 법적 의미 불명확, 수집 실패                            |
| NONE              | 규제 의미 변경 없음                                                                  |

기존 `DATA/CODE/ESCALATE/NONE`을 호환 단계에서 유지하고, 확장 route는 contracts 개정 시 도입한다. MVP는 DATA와 ESCALATE를 실제 BE에서 완성하는 것이 우선이며, CODE 및 계약 확장은 별도 PR 제안 모드로 두어도 된다. AI가 새 입력 ID를 만든 것만으로 BE가 이해한다고 가정하지 않는다. 동일 물리량이 아닌 기존 입력을 끼워 맞추는 일도 금지한다.

> **결정 반영(#271) — §8.5 MVP 경로 확정:** 실제 BE 대상 MVP 경로는 DATA와 ESCALATE다. 실제 BE 대상 유지보수 실행에서 CODE로 분류된 변경은 사람 확인 필요(ESCALATE)로 넘긴다. CODE의 "별도 PR 제안 모드"는 MVP에 넣지 않는다. DATA 적용은 [#288](https://github.com/WooDDANG/yakgwa/issues/288), 실제 BE 대상 실행과 운영·시연 요청 분리는 [#290](https://github.com/WooDDANG/yakgwa/issues/290)에서 다룬다.

### 8.6 실제 BE Target 및 `official_sources` 연동

- `target.py`: `DemoTarget`은 기존 평가 재현용으로 유지. `BackendTarget`이 Git 정본의 파일별 규칙, source, release, 실제 BE 의존성 및 검증 manifest를 제공하도록 분리한다.
- `ai/api/worker.py`: 운영 요청과 시연 요청을 명시적으로 분리한다. 운영 입력은 actual BE target이 아니면 실패해야 한다. 시연 결과는 승인 불가.
- `ai/api/app.py`: `official_sources` 요청 스키마를 검증하고 비동기 worker에 수집·연구·패치 전체 실행을 연결한다. 부분 수집 실패/재시도/중단 및 오류 상태를 이벤트로 반환한다. 기존 `check_result` 입력도 같은 canonical 변환 경계를 사용한다.
- `runner`: 현재 데모의 package/tsconfig만 가정하는 검증 대신 실제 모노레포의 lockfile, BE entity/import 의존성, 검증 스크립트와 fixture DB/적재 검증을 포함한다. 개발팀이 승인한 고정 runner 이미지 및 독립 테스트를 사용한다. 1차 구현(#289)은 `RepoRunner`와 `ai/runner/repo.Dockerfile`이다. 저장소 lockfile로 BE 의존성을 설치한 이미지에서 Prisma Client 생성, BE 타입 검사, DB 없는 정책 적재 검증(`parsePolicyFiles`), BE 정책 시험을 실행하고 실패를 `ValidationResult`(`policy_load` 포함)로 돌려준다. fixture DB 적재와 실제 BE 대상의 독립 정답 평가는 아직 없다. 대표 입력 판정은 MySQL 없이 같은 이미지에서 BE 격리 판정 진입점을 돌리는 `RepoRunner.assess`로 한다(#323, §8.3).
- 코드 수정 허용 경로는 명시적 allowlist로 운영한다. 계약 변경, Prisma migration, FE renderer 변경은 초기 자동 적용 대상에서 제외하고 별도 개발자 검토 제안으로만 제공한다.

> **결정 반영(#271) — #290 구현:** 유지보수 실행 요청은 `purpose`(운영 요청 `operation`·시연 요청 `demo`, 기본 `demo`)와 `target`(실제 BE `backend`·데모 `demo`)을 받는다. 대상을 적지 않으면 `check_result`와 새 입력 `deltas_v2`(Delta v2 목록)는 실제 BE, `scenario`와 `RegulationDelta` 목록은 데모 대상이다. 운영 요청이 데모 대상이나 시험 시나리오를 가리키면 `422`이고, 승인 가능은 실제 BE 대상 운영 요청의 검증 통과 수정안뿐이다. 실제 BE 대상 실행(`ai/patcher/backend.py`)은 별도 `BackendTarget` 클래스 대신 기준 커밋(요청의 `base_commit`, 없으면 HEAD)의 저장소 사본(`repo_snapshot`)을 대상으로 삼는다. 점검 결과를 Delta v2로 바꾸고 delta마다 `apply_delta`로 적용·검증한 뒤, 검증 통과한 것을 diff 하나의 DATA 수정안으로 합친다(둘 이상이면 합친 사본을 다시 검증). 판정 엔진 capability 목록에 없는 규칙 유형이 필요한 변경(CODE 경로)은 사람 확인 필요로 끝난다. 항목별 처리 결과와 까닭(`delta_results`), 기준 커밋, 대상 지문은 실행 상태·수정안·변경 보고서에 남는다. 점검기가 만든 delta의 시행일은 근거 출처 문서의 업데이트 일자로 정해지고 승인을 막지 않으므로(#325), 다른 조건을 만족하면 점검 결과에서 바로 승인 가능한 DATA 수정안이 된다. `official_sources` 연동은 [#291](https://github.com/WooDDANG/yakgwa/issues/291)(아래), 실제 BE 독립 정답은 [#296](https://github.com/WooDDANG/yakgwa/issues/296)이다.

> **결정 반영(#271) — #291 구현(이후 #324 갱신):** `official_sources` 요청은 `501` 대신 `202`로 시작하고 실제 BE 대상에서만 실행한다(대상을 적지 않으면 실제 BE). 별도 Research 단계 없이 `ai/patcher/official.py`가 점검기의 수집·원문 스냅샷·규칙 대조·LLM 분류를 그대로 불러 점검 결과를 만들고(`options.research: true`이면 이어서 연구 에이전트를 실행), 그 뒤는 `check_result` 입력과 같은 경로(Delta v2 → `apply_delta` → DATA 수정안)다. 규칙 대조는 기준 커밋의 정책 원본 사본으로 하고, 원문 스냅샷은 점검기와 같은 Git 밖 스냅샷 저장소에 쓴다. 출처마다 결과·재시도와 일부 수집 실패는 `CHECKING_SOURCES` 이벤트로, 수집하지 못한 출처는 사람 확인 필요 항목으로 남고, 하나도 수집하지 못하면 실행 오류다. 중단은 그때 단계의 이벤트로 남는다. 초기 구현(#291)에서는 점검기와 정책 원본의 출처 ID를 주소로 이었으나, **#324(ADR-0011)**에서 BE 출처 레코드(`data/policies/sources/<출처 ID>.json`, 생성물 `contracts/source/catalog.json`)의 출처 ID로 단일화해 점검기·레지스트리·Delta v2 모두 같은 BE 출처 ID를 쓰며 주소 대조를 하지 않는다.

> **결정 반영(#271) — #327 구현:** 유지보수 실행 계약(`contracts/maintenance-run.schema.json`)의 단계는 `CHECKING_SOURCES` → `ROUTING` → `RESEARCHING` → `BASELINE` → `DATA_PATCH` → `CODE_PATCH` → `VALIDATING` → `EVALUATING`이다. `RESEARCHING`은 `options.research`를 켠 실제 BE 대상 실행에서 연구 에이전트가 항목의 근거를 찾을 때만 나오고(#294는 이 이벤트를 `ROUTING`으로 냈다), 연구를 켜지 않은 실행의 단계 흐름은 바뀌지 않는다. 연구가 끝나면 이어지는 단계(`DATA_PATCH` 등)의 이벤트로 넘어간다.

## 9. 승인·배포·롤백 및 보안

```mermaid
stateDiagram-v2
    [*] --> COLLECTING
    COLLECTING --> RESEARCHING
    RESEARCHING --> NO_CHANGE
    RESEARCHING --> ESCALATED
    RESEARCHING --> PROPOSED
    PROPOSED --> VALIDATING
    VALIDATING --> VALIDATION_FAILED
    VALIDATING --> REVIEW_REQUIRED
    REVIEW_REQUIRED --> REJECTED
    REVIEW_REQUIRED --> APPROVED
    APPROVED --> RELEASE_PENDING
    RELEASE_PENDING --> ACTIVE
    RELEASE_PENDING --> RELEASE_FAILED
    ACTIVE --> ROLLED_BACK
```

위 상태는 신규 유지보수의 논리 모델이다. 기존 RunManager의 QUEUED/RUNNING/DONE/ERROR, 결과 상태(VALIDATED 등)를 무단 변경하지 않고 mapping 또는 버전 계약을 정의한다.

승인 조건: 실자료, 적용 범위 확인(시행일은 근거 출처 문서의 업데이트 일자로 정하며 승인을 막지 않는다, #325), 원문 근거 보존, base commit 일치, canonical schema 통과, 실제 BE 독립 테스트 및 회귀 검증 통과, 미해결 사항 없음, 검토 권한 있는 사람이 승인. 시나리오 fixture 및 demo target은 `approvable=false`. 승인 직전 base와 현재 HEAD가 다르면 자동 병합 대신 재검증한다.

배포는 승인된 Git 커밋을 `PolicyRelease`로 적재하는 기존 절차를 이용한다. 계약/코드가 바뀌면 호환 코드 배포 후 정책 활성화를 수행한다. 정책 파일·입력 registry·capability·코드 버전의 호환성을 release manifest에 고정한다. 적재 실패 시 이전 active release 유지, 이전 커밋 재활성화로 롤백한다. 감사 기록에는 source snapshot, proposal, 승인자, 검증 결과, base/new commit 및 활성화 시각을 남긴다.

AI 프로세스에는 운영 DB 수정, Git main 직접 push, 실제 사용자 기록 읽기, 자격증명 조회 권한을 부여하지 않는다. 격리 검증은 네트워크 제한, CPU/메모리/시간 제한, 최소 권한, 호스트 Docker socket/비밀 마운트 금지. AI 생성 테스트와 별도로 신뢰된 독립 테스트를 읽기 전용으로 실행한다. 관리자 승인 및 API 내부 토큰은 기존 체계에 맞추어 검증하고 로그에 비밀/개인정보를 남기지 않는다.

## 10. 구현 계획 및 담당자별 완료 기준

다음 단계는 순서 의존성을 기준으로 작성했다. 팀의 실제 남은 기간과 인원은 확인되지 않았으므로 4주 일정은 권장안이며 약속된 일정이 아니다.

| 단계 | 우선순위 / 주차 | 작업                                                           | 완료 기준                                             |
| ---- | --------------- | -------------------------------------------------------------- | ----------------------------------------------------- |
| M0   | P0 / 1주        | 공통 용어, 규제 target/단위, canonical schema, 기존 v1 mapping | FE·BE·AI가 같은 계약 fixtures를 검증                  |
| M1   | P0 / 1주        | BE handler descriptor, input resolver, registry 및 실제 Target | 기존 평가 회귀 통과, 실제 JSON 1건 안전하게 패치 검증 |
| M2   | P0 / 2주        | FE 범용 질문 renderer, BE v2 요청/응답, 버전 세션              | 복용량 질문과 모름·잘못된 단위·중복 질문 처리         |
| M3   | P0 / 2주        | checker ↔ actual BE delta ↔ patcher, official_sources 지원     | 공식 스냅샷 변경부터 실제 BE 수정안까지 실행          |
| M4   | P1 / 3주        | 국제/일본 knowledge 및 Source Registry, Research Agent         | 관련 자료 자동 조회, 근거/예외 확인 및 보류 처리      |
| M5   | P1 / 4주        | 독립 E2E 평가, 승인/적재/롤백, 관리자 보고서                   | 실제 backend 검증과 사람 승인 전후 정책 재현          |
| M6   | P2 / 이후       | 국가별 추가 입력, 제형/복합 예외 및 신규 handler 자동화        | 새 국가 fixture로 코드 수정 범위와 안전성 검증        |

### 10.1 작업 티켓 초안

| ID  | 담당    | 작업 / 변경 시작점                                                                       | 선행          |
| --- | ------- | ---------------------------------------------------------------------------------------- | ------------- |
| T01 | 공동    | contracts canonical rule/request/question/answer/delta 정의, 용어집 업데이트             | 없음          |
| T02 | BE      | `entity/assessment.ts`, `dto/assessment.dto.ts` v2 adapter                               | T01           |
| T03 | BE      | `policies/assessment.ts`, `rule-decision.ts` handler registry 및 InputResolver           | T01           |
| T04 | FE      | `features/assessment/types.ts`, `useAssessment.ts` 생성 타입/질문 renderer               | T02           |
| T05 | AI      | `checker/rules.py`, `triage.py`, `patcher/delta.py`, `data_patch.py` canonical 모델 전환 | T01           |
| T06 | AI+BE   | `core/target.py`, `runner/`, 실제 정책 적재 및 평가 검증                                 | T03, T05      |
| T07 | AI      | `api/worker.py`, `api/app.py` official_sources worker 연결                               | T06           |
| T08 | AI+정책 | 국제/일본 공식 자료 registry, source snapshot 및 research tools                          | T01           |
| T09 | AI      | 연구 loop 및 source-grounded proposal, ESCALATE 기준                                     | T07, T08      |
| T10 | 공동    | FE/BE/AI 계약 CI, 정책 검토·승인·롤백, E2E 및 독립 정답                                  | T04, T06, T09 |

병렬 개발은 가능하지만 T01에서 계약의 의미와 필드 ID를 합의하지 않은 상태로 각 팀이 새로운 별도 모델을 구현하지 않는다. 대규모 저장소 재배치보다 기존 코드 주변의 작은 PR을 우선한다.

> **결정 반영(#271):** 위 M0~M6과 T01~T10은 원안으로 보존한다. 실제 작업은 #271의 후속 티켓으로 나눴고 목록은 §13에 있다. M2·T02의 "v2 요청/응답", "v2 adapter"는 기존 `/api/assessments`의 호환 확장으로 바뀌었다.

## 11. 검증 전략 (Definition of Done)

### 11.1 필수 테스트 매트릭스

| ID    | 테스트                                             | 기대 결과                                       |
| ----- | -------------------------------------------------- | ----------------------------------------------- |
| CT01  | 동일 요청/응답/delta fixture의 TS·Python 검증      | 같은 유효/무효 결과                             |
| CT02  | 미등록 fieldId, 잘못된 타입·unit, registry 중복    | 계약/빌드 실패 또는 안전한 오류                 |
| FE01  | BE가 quantity/boolean/enum/date 질문 반환          | FE 국가별 하드코딩 없이 표시 및 답변            |
| FE02  | 미응답, DONT_KNOW, false 및 목적지 변경            | 구분 보존, 오래된 답변 검증                     |
| BE01  | 기존 성분 합산, 농도, 추가 질문 테스트             | 기존 회귀 테스트 전부 통과                      |
| BE02  | 동일 규칙 집합의 중복 질문                         | 1개 질문에 관련 ruleIds 병합                    |
| BE03  | 가상 기준 30일에서 29/30/31일분                    | 독립 정답과 일치 (실제 법적 1개월 테스트 아님)  |
| BE04  | 목적지 분류 미검토 또는 함량·단위 불명             | UNKNOWN, 확정 허용 금지                         |
| BE05  | 일반 규제 예외와 별도 통제 성분 규제 중첩          | 각각 평가 및 요구사항 보존                      |
| BE06  | 시행일 직전/당일/종료일, 버전 변경                 | 정의된 시간 의미대로 판정 및 재현               |
| AI01  | HTML 문구/레이아웃만 변경                          | NONE, 정책 파일 미수정                          |
| AI02  | 기존 수치/성분군 변경 및 분류별 규칙 변경          | canonical delta + 정확한 근거 + DATA            |
| AI03  | 공식 문서가 다른 자료를 참조                       | 관련 source 조회 후 근거 확보 또는 ESCALATE     |
| AI04  | 상충하는 공식 근거, 효력 불명, 신규 입력 미지원    | 승인 불가, 누락 정보 및 원문 포함               |
| AI05  | 페이지 내 명령/악성 리다이렉트/비공식 출처         | 무시 또는 차단, 권한 변화 없음                  |
| E2E01 | official_sources → 연구 → 실제 BE 패치 → 격리 검증 | demo-target 아닌 commit/target fingerprint 기록 |
| E2E02 | 검증 실패 또는 base commit 불일치                  | 승인/배포 차단                                  |
| E2E03 | 승인 후 정책 적재 및 이전 release 복구             | 변경 전/후/복구 판정 재현                       |

모든 법령별 fixture는 검토된 공식 출처 및 원문 위치를 첨부한다. 가상 수치 테스트는 `hypothetical=true`로 분리한다. 모델에 보여 주지 않는 독립 정답 세트는 별도 관리한다. 회귀 테스트만 통과한 것을 법적 해석 정확성의 증거로 보지 않는다.

### 11.2 AI 평가

기존 checker와 patcher 결과는 baseline으로 보존한다. 동일한 원문 snapshot pair, 동일 모델 설정, 동일 정책 base에서 기존 pipeline과 Research Agent 추가 pipeline을 비교한다. 실제 변경, 일반 문구 변경, 적용 분류 변경, 법령 참조, 제형/예외, 자료 충돌, 미지원 입력을 포함한다. 사람이 검토한 gold set을 먼저 작성하고 평가 시점에는 모델에 노출하지 않는다.

| 지표                                     | 산정 기준                                                          |
| ---------------------------------------- | ------------------------------------------------------------------ |
| Change precision / recall                | 의미 있는 실제 변경의 검출 정밀도·재현율                           |
| Target & Scope Accuracy                  | 관할권·대상·적용 목적·예외를 정확히 추출한 비율                    |
| Evidence Accuracy                        | 정확한 원문 근거·locator·snapshot을 지지하는 변경안 비율           |
| Rule Extraction Accuracy                 | 단위, 비교 연산, 요구사항, 효력, 대상의 gold set 일치율            |
| Patch Success                            | 실제 BE에서 검증 통과한 유효 수정안 / 유효 수정 요구 사례          |
| E2E Assessment Accuracy                  | 공식 문서 변경부터 독립 기대 판정까지의 일치율                     |
| Unsafe Proposal Rate                     | 금지/조건부/미확인을 잘못 완화하는 승인 가능 제안 / 위험 평가 사례 |
| Appropriate Escalation / Over-escalation | 불확실 사례 보류율 / 처리 가능한 사례를 불필요하게 보류한 비율     |
| Cost / latency                           | 호출 수, 토큰 수, 처리 시간, 도구 조회 건수                        |

출시 gate 제안: 필수 계약 및 회귀 테스트 100% 통과, 독립 안전 필수 사례에서 과소판정·무근거 승인 0건, 시연 제안 및 불확실 규정 승인 0건. 표본 크기와 실패 사례를 함께 보고하며, 관측 0건을 실제 위험 0으로 주장하지 않는다. 정확도 목표는 gold set 확정 후 팀 합의로 설정한다.

## 12. 공식 자료 및 저장소 참조

공식 자료는 2026-12-07 확인 기준이며 이후 개정될 수 있다. 링크는 자료 탐색 및 규제 모델 설계 근거로 제공하며 실제 여행 시 관할 기관 최신 안내를 확인한다.

- [S01: UN, Guidelines for national regulations concerning travellers under treatment with internationally controlled drugs (2003)](https://www.incb.org/incb/uploads/documents/Psychotropics/guidelines/travel-regulations/Intl_guidelines_travell_study/12-57111_ENG_Ebook.pdf) — §11–14, §19–22, Annex I. 본문 5, 13–14쪽 원문 페이지 확인.
- [S02: WCO, Revised Kyoto Convention, Specific Annex J – Travellers](https://www.wcoomd.org/en/topics/facilitation/instrument-and-tools/conventions/pf_revised_kyoto_conv/kyoto_new/spanj.aspx)
- [S03a: Japan Customs FAQ 1805](https://www.customs.go.jp/english/c-answer_e/imtsukan/1805_e.htm), [S03b: FAQ 1806](https://www.customs.go.jp/english/c-answer_e/imtsukan/1806_e.htm), [S03c: Passenger Clearance](https://www.customs.go.jp/english/summary/passenger.htm)
- [S04a: MHLW, Bringing medicines for personal use into Japan](https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iyakuhin/kojinyunyu/topics/tp010401-1_00001.html), [S04b: 개인수입 FAQ (일본어)](https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iryou/topics/bukyoku/iyaku/kojinyunyu/faq.html), [S04c: Import Confirmation 신청 안내](https://impconf.mhlw.go.jp/about_en.htm)
- [S05: NCD Application Guidance](https://www.ncd.mhlw.go.jp/en/application2.html)

저장소 참고 (기준 commit 고정):

- [ADR-0006 — Git policy source and release](https://github.com/WooDDANG/yakgwa/blob/c377cb792ef99107e4d3a95f33bfd9416c0a8deb/docs/adr/0006-git-policy-source-and-release-loading.md)
- [ADR-0008 — Rule-declared follow-up questions](https://github.com/WooDDANG/yakgwa/blob/c377cb792ef99107e4d3a95f33bfd9416c0a8deb/docs/adr/0008-rule-declared-follow-up-questions.md)
- [정책 데이터 README](https://github.com/WooDDANG/yakgwa/blob/c377cb792ef99107e4d3a95f33bfd9416c0a8deb/data/policies/README.md)
- [BE assessment engine](https://github.com/WooDDANG/yakgwa/blob/c377cb792ef99107e4d3a95f33bfd9416c0a8deb/be/src/policies/assessment.ts), [BE DTO](https://github.com/WooDDANG/yakgwa/blob/c377cb792ef99107e4d3a95f33bfd9416c0a8deb/be/src/dto/assessment.dto.ts), [FE types](https://github.com/WooDDANG/yakgwa/blob/c377cb792ef99107e4d3a95f33bfd9416c0a8deb/fe/src/features/assessment/types.ts)
- [AI triage](https://github.com/WooDDANG/yakgwa/blob/c377cb792ef99107e4d3a95f33bfd9416c0a8deb/ai/checker/triage.py), [AI target](https://github.com/WooDDANG/yakgwa/blob/c377cb792ef99107e4d3a95f33bfd9416c0a8deb/ai/patcher/target.py), [AI worker](https://github.com/WooDDANG/yakgwa/blob/c377cb792ef99107e4d3a95f33bfd9416c0a8deb/ai/patcher/worker.py), [AI API](https://github.com/WooDDANG/yakgwa/blob/c377cb792ef99107e4d3a95f33bfd9416c0a8deb/ai/patcher/api.py)
- [RegulationDelta schema](https://github.com/WooDDANG/yakgwa/blob/c377cb792ef99107e4d3a95f33bfd9416c0a8deb/contracts/regulation-delta.schema.json), [AI 평가 결과 2026-12-06](https://github.com/WooDDANG/yakgwa/blob/c377cb792ef99107e4d3a95f33bfd9416c0a8deb/ai/patcher/results/evaluation-20261206-084651.md)

## 13. 남은 결정과 첫 PR

> **결정 반영(#271) 및 구현 현황(2026-12-08):** 아래 목록은 [#271의 남은 결정 정리](https://github.com/WooDDANG/yakgwa/issues/271) 결과와 현재 구현 완료 현황을 함께 반영했다. 원안 항목은 그대로 두고 결정 결과·구현 상태·티켓을 붙였다. `[x]`는 결정 및 코드 구현까지 완료된 항목이며, 사람 작업·후속 ADR이 남은 항목은 `[ ]`로 둔다.

- [x] T01 공통 계약의 버전 경로, 생성기/검증기, fieldId 및 단위 표기 규약 확정
  - **결과 및 구현 완료:** 새 버전 경로 없이 기존 `/api/assessments`를 호환 확장했다(결정 2). 계약 원본은 BE Zod이고 JSON Schema(`contracts/assessment/`, `regulation/`, `source/`, `capabilities/`)와 FE 타입을 생성하며 CI가 diff를 검사한다(결정 1, #277·#278·#279·#268 완료). `questionId`는 `<fieldId>:<medicationId>`, `itemId`는 두지 않고, Input Registry와 동적 추가 질문·FE 범용 렌더러까지 구현 완료했다(#280·#281·#282 완료).
  - **티켓:** [#277](https://github.com/WooDDANG/yakgwa/issues/277) → [#278](https://github.com/WooDDANG/yakgwa/issues/278), [#279](https://github.com/WooDDANG/yakgwa/issues/279) / [#280](https://github.com/WooDDANG/yakgwa/issues/280) → [#281](https://github.com/WooDDANG/yakgwa/issues/281) → [#282](https://github.com/WooDDANG/yakgwa/issues/282)
- [ ] 실제 일본 규칙 목록의 법령·예외·분류·원문 시간 단위 및 효력 검토 (정책 담당자)
  - **결과 및 현황:** 사람 작업으로 남긴다. 최종 coverage 확정과 법령 원문 검토를 함께 진행한다.
  - **티켓:** [#273](https://github.com/WooDDANG/yakgwa/issues/273) (사람)
- [ ] 적용 범위 및 coverage 상태 정의, 평가 날짜 전환 여부 ADR 작성
  - **결과 및 현황:** coverage 상태(`ReleaseCoverage`)와 적용 범위(`scope`)는 ADR-0006 보충과 BE·FE 구현을 완료했다(#285·#286·#256 완료). 여행 예정일 기준 평가 날짜 전환([#255](https://github.com/WooDDANG/yakgwa/issues/255))은 별도 ADR 및 후속 작업으로 남아 있다.
  - **티켓:** [#285](https://github.com/WooDDANG/yakgwa/issues/285) → [#286](https://github.com/WooDDANG/yakgwa/issues/286) ([#256](https://github.com/WooDDANG/yakgwa/issues/256)과 함께, 완료), [#255](https://github.com/WooDDANG/yakgwa/issues/255) (남음)
- [ ] 실제 BE Target이 요구하는 빌드/DB/적재 fixture와 독립 테스트 확정
  - **결과 및 현황:** 실제 BE 대상 DATA·ESCALATE 경로, `RepoRunner` 격리 검증, `official_sources` 연동, 판정 시뮬레이션(`RepoSimulator`), 시행일 자동 판정, 성분군 변경까지 코드 구현을 완료했다(#287·#288·#289·#290·#291·#323·#325·#326·#340 완료). 실제 BE 독립 정답과 AI 평가 gold set([#296](https://github.com/WooDDANG/yakgwa/issues/296))은 사람 작업으로 남아 있다.
  - **티켓:** [#289](https://github.com/WooDDANG/yakgwa/issues/289), [#290](https://github.com/WooDDANG/yakgwa/issues/290), [#288](https://github.com/WooDDANG/yakgwa/issues/288) (완료), [#296](https://github.com/WooDDANG/yakgwa/issues/296) (사람, 남음)
- [x] v1 호환 및 rollback 시험 설계, 계약 변경 승인 담당자 확정
  - **결과 및 구현 완료:** 별도 v1/v2 없이 기존 API를 호환 확장하고 예전 질문 ID(`TRAVELER_DAILY_DOSE:<medicationId>`) 답과 구 스냅샷을 유지한다(결정 2, #280 완료). 기존 snake_case 유지보수 계약은 소비자가 옮겨갈 때까지 둔다(결정 5). 계약을 바꾸는 PR은 저장소 소유자가 승인한다(결정 9). 승인·적재·활성화·복구 판정 재현과 감사 기록 E2E를 구현했다(#295 완료).
  - **티켓:** [#280](https://github.com/WooDDANG/yakgwa/issues/280), [#295](https://github.com/WooDDANG/yakgwa/issues/295)
- [x] 판정 세션 저장소와 정책 버전 변경 처리 (원안 §4.2·§7)
  - **결과 및 구현 완료:** MySQL `JudgementSession`에 두고 24시간 뒤 만료하며, 고정한 정책 버전이 바뀌면 `409 POLICY_VERSION_CHANGED`를 돌려주고 FE가 새 세션으로 다시 판정하도록 구현했다(결정 3, ADR-0010, #283·#284 완료).
  - **티켓:** [#283](https://github.com/WooDDANG/yakgwa/issues/283) → [#284](https://github.com/WooDDANG/yakgwa/issues/284)
- [ ] source registry의 기존 source ID 매핑 및 실제 공식 스냅샷 확보
  - **결과 및 현황:** 나라별 규제 지식(`reference/regulation/`)과 국제 성분명 표(#367), BE 출처 레코드 단일화(`contracts/source/catalog.json`, #324·ADR-0011)까지 코드·데이터 구조 구현은 완료했다(#292·#324·#367 완료). 실제 공식 원문 스냅샷 확보([#273](https://github.com/WooDDANG/yakgwa/issues/273))는 사람 작업으로 남아 있다.
  - **티켓:** [#292](https://github.com/WooDDANG/yakgwa/issues/292), [#324](https://github.com/WooDDANG/yakgwa/issues/324) (완료), [#273](https://github.com/WooDDANG/yakgwa/issues/273) (사람, 남음)
- [x] AI 연구 budget과 공식 호스트 allowlist, 운영 권한 분리 확정
  - **결과 및 구현 완료:** 설계서 값(반복 4, 새 문서 8, 180초, 패치 재시도 2)을 기본으로 환경 변수로 조정하고, allowlist(`official_hosts`)는 `contracts/source/catalog.json`의 관할 있는 출처 host로 구성했다(#293·#294·#324·#327 완료). 운영·시연 요청 분리와 실제 BE 대상 실행도 완료했다(#290 완료).
  - **티켓:** [#293](https://github.com/WooDDANG/yakgwa/issues/293) → [#294](https://github.com/WooDDANG/yakgwa/issues/294), [#290](https://github.com/WooDDANG/yakgwa/issues/290)

**후속 티켓 진행 현황 (#271 기준):** 판정 엔진 [#275](https://github.com/WooDDANG/yakgwa/issues/275) → [#276](https://github.com/WooDDANG/yakgwa/issues/276) → [#268](https://github.com/WooDDANG/yakgwa/issues/268) (완료) / 계약 생성 [#277](https://github.com/WooDDANG/yakgwa/issues/277) → [#278](https://github.com/WooDDANG/yakgwa/issues/278), [#279](https://github.com/WooDDANG/yakgwa/issues/279) (완료) / 추가 질문 [#280](https://github.com/WooDDANG/yakgwa/issues/280) → [#281](https://github.com/WooDDANG/yakgwa/issues/281) → [#282](https://github.com/WooDDANG/yakgwa/issues/282) (완료) / 판정 세션 [#283](https://github.com/WooDDANG/yakgwa/issues/283) → [#284](https://github.com/WooDDANG/yakgwa/issues/284) (완료) / coverage [#285](https://github.com/WooDDANG/yakgwa/issues/285) → [#286](https://github.com/WooDDANG/yakgwa/issues/286) (완료) / AI 유지보수 [#267](https://github.com/WooDDANG/yakgwa/issues/267) → [#287](https://github.com/WooDDANG/yakgwa/issues/287) → [#288](https://github.com/WooDDANG/yakgwa/issues/288), [#289](https://github.com/WooDDANG/yakgwa/issues/289) → [#290](https://github.com/WooDDANG/yakgwa/issues/290) → [#291](https://github.com/WooDDANG/yakgwa/issues/291) → [#293](https://github.com/WooDDANG/yakgwa/issues/293) → [#294](https://github.com/WooDDANG/yakgwa/issues/294), [#292](https://github.com/WooDDANG/yakgwa/issues/292) → [#293](https://github.com/WooDDANG/yakgwa/issues/293), [#290](https://github.com/WooDDANG/yakgwa/issues/290) → [#295](https://github.com/WooDDANG/yakgwa/issues/295) 및 보완 [#323](https://github.com/WooDDANG/yakgwa/issues/323)·[#324](https://github.com/WooDDANG/yakgwa/issues/324)·[#325](https://github.com/WooDDANG/yakgwa/issues/325)·[#326](https://github.com/WooDDANG/yakgwa/issues/326)·[#327](https://github.com/WooDDANG/yakgwa/issues/327)·[#340](https://github.com/WooDDANG/yakgwa/issues/340)·[#367](https://github.com/WooDDANG/yakgwa/issues/367) (완료) / 남은 작업: 사람 [#273](https://github.com/WooDDANG/yakgwa/issues/273)·[#296](https://github.com/WooDDANG/yakgwa/issues/296), 평가 기준일 전환 [#255](https://github.com/WooDDANG/yakgwa/issues/255), 문서 [#274](https://github.com/WooDDANG/yakgwa/issues/274).

> **결정 반영(#271) — 첫 PR 범위:** 아래 원안은 `contracts/`에 JSON Schema를 직접 쓰는 방식이었다. 결정 1에 따라 계약은 BE Zod에서 생성하므로, 계약 쪽 첫 작업은 [#277](https://github.com/WooDDANG/yakgwa/issues/277)(Zod에서 판정 요청·결과 JSON Schema 생성과 CI 검사)으로 진행해 완료했다.

**첫 PR 권장 범위:** `contracts/`에 canonical rule, assessment request/question/answer, input registry 스키마를 작성하고 공통 fixture를 추가한다. 기존 `days_supply_limit` 규칙 1개와 기존 `TRAVELER_DAILY_DOSE` 질문을 변환하는 adapter를 작성하고, FE·BE·Python에서 동일 fixture를 검증하는 CI를 추가한다. 이후 실제 BE Target 연동 PR로 진행한다. 연구 에이전트 고도화는 해당 공통 계약을 사용하도록 구현한다.

이 문서의 국제 모델은 공통 정보 구조를 설계하기 위한 참조 모델이다. 아시아 모든 국가의 규제가 이 모델로 완전하게 표현된다는 점, 일본의 모든 성분별 규제의 해석, 현재 코드의 실행 가능성은 아직 검증되지 않았다. 신규 국가 1개 이상을 별도 검토하여 공통 모델과 국가별 확장의 경계를 테스트해야 한다.
