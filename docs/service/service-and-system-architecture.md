# [P-Project] 약과 (YakGwa) 서비스 기획서 및 시스템 아키텍처 명세서

> 작성 당시의 설계안입니다. 저장소에서 채택한 아키텍처 결정은 [ADR](../adr/)에서 확인할 수 있습니다. 현재 MVP 범위는 [저장소 README](../../README.md#서비스-범위-및-법적-면책-고지)에 정리되어 있습니다.

---

## 1. 프로젝트 개요 (Overview)

- **서비스명:** 약과 (YakGwa)
- **슬로건:** _"해외 갈 때 약 챙기는 일? 약과지!"_
- **도메인:** 2026-2학기 가천대학교 P-Project (University Project)
- **배경 및 문제 정의 (Problem Statement):**
  - 대한민국에서는 일상적인 감기약, 진통제, 비염약, ADHD 치료제, 다이어트 보조제 등이 목적 국가(일본, 싱가포르, 미국 등)에서는 마약류·향정신성 의약품 또는 금지 성분으로 분류되어 공항 세관 적발 및 구금 위험 발생.
  - 국가별 세관 규정 및 의약품 반출입 가이드라인이 외교부, 관세청, 각국 대사관에 파편화되어 있어 일반 여행자가 사전에 확인하기 극도로 어려움.
- **핵심 목표 (Goal):**
  - 여행자가 복용 중인 약품명이나 처방전을 입력하고 방문 국가를 선택하면, **반출입 가능 여부(허용 / 신고 필요 / 반입 금지)**를 3초 만에 판정.
  - 반입 금지 성분 발견 시 **대체 가능 일반의약품 추천** 및 통관에 필요한 **영문 증명서 양식 안내** 원스톱 제공.

---

## 2. 타깃 사용자 & 핵심 페르소나 (Target Persona)

1. **만성질환 / 정기 처방약 복용자:** 혈압약, 당뇨약, 호르몬제, 정신건강의학과 처방약 등을 해외 장기 체류 시 지참해야 하는 사용자.
2. **단기 해외 여행객:** 상비약(종합감기약, 진통제, 소화제 등)을 챙기면서 세관 적발 여부가 불안한 사용자.
3. **출장 / 유학 준비생:** 장기간 의약품을 다량 반출해야 하여 영문 의사 소견서 및 사전 반입 허가 절차가 필요한 사용자.

---

## 3. 핵심 기능 요구사항 (Core Requirements)

### 1) 약품 성분 식별 & 매핑 엔진

- 제품명(예: 타이레놀, 콘서타 등) 검색 시 주성분(Active Ingredients) 자동 매핑.
- 식품의약품안전처 의약품 개방 데이터 연동 (일반의약품 / 전문의약품 성분 코드 매핑).

### 2) 국가별 의약품 규제 룰 엔진 (Compliance Rule Engine)

- 국가별 3단계 판정 체계:
  - 🟢 **Pass (자유 반입):** 개인 복용 목적 통상 용량 허용.
  - 🟡 **Warning (조건부 반입 / 신고 필요):** 영문 처방전/의사 소견서 지참 필수 또는 일정 수량 이하만 허용.
  - 🔴 **Danger (반입 절대 금지):** 해당 국가 법률상 마약류/각성제 규제로 적발 시 처벌 대상 (예: 슈도에페드린, 메틸페니데이트 등).

### 3) 통관 가이드 & 영문 서식 지원

- 필요 서류 체크리스트 제공 (영문 처방전, 의사 소견서, 반입 허가 사전 승인증).
- 대체 성분 가이드 (현지 약국에서 구매 가능한 대체 성분명 영문 표기 안내).

---

## 4. User Flow 및 하이브리드 처리 파이프라인

```
[사용자 입력: 텍스트 검색 OR 처방전/약봉투 사진 업로드]
         │
         ▼
[1단계: Vision LLM 비정형 파싱 (TypeScript + Zod Structured Output)]
 - 처방전 이미지 내 비정형 텍스트에서 약품명, 용량, 복용법 추출
 - Zod Schema 기반 타입 안전(Type-safe) JSON 반환
         │
         ▼
[2단계: 정밀 품목 매핑 & 퍼지 매칭 (Fuzzy Matching Engine)]
 - 병원 약칭/상품명 ➔ 식약처 표준 품목기준코드 및 INN(국제 일반명 성분) 매핑
         │
         ▼
[3단계: 결정론적 규제 판정 룰 엔진 (Deterministic Compliance Engine)]
 - 0% 환각 보장 순수 알고리즘 (TypeScript / PostgreSQL)
 - 목적지 국가 규제 DB 대조 ➔ 🚦 Pass / Warning / Danger 판정
         │
         ▼
[4단계: 통관 가이드 및 영문 소명 카드 생성 (Customs Card Generation)]
 - 세관원 제출용 영문 성분 증빙 카드 (YakGwa Customs Card)
 - 국내 담당 의사용 영문 소견서 발급 요청 체크리스트
```

---

## 5. 시스템 아키텍처 및 기술 스택 (React + TS/Express 분리형 아키텍처)

### 1) 기술 스택 명세

- **Front-end:**
  - React (Vite 기반 SPA)
  - TypeScript
  - Styling: Tailwind CSS + shadcn/ui (모바일 퍼스트 반응형 레이아웃)
  - State/Data Fetching: TanStack Query (React Query) + Axios
- **Back-end:**
  - Runtime & Language: Node.js + TypeScript
  - Framework: Express.js (RESTful API)
  - File Upload Middleware: Multer (처방전/약봉투 이미지 메모리 버퍼 처리)
  - Validation: Zod (Vision LLM 응답 검증 및 Request DTO 유효성 검사)
- **AI / Multimodal:**
  - Google Gemini 2.0 Flash Vision / OpenAI GPT-4o-mini
  - SDK: `@google/genai` (또는 official OpenAI SDK)
- **Database & ORM:**
  - PostgreSQL (Supabase / Neon DB 또는 로컬 Docker)
  - ORM: Prisma (또는 Drizzle ORM)
  - Search: PostgreSQL `pg_trgm` (Trigram) 확장 활성화 ➔ 약품명 유사도/퍼지 검색 지원
- **API Contracts:**
  - `POST /api/v1/prescriptions/analyze` (멀티파트 처방전 이미지 업로드 ➔ Vision 파싱 ➔ 약품 후보군 반환)
  - `POST /api/v1/compliance/check` (선택된 약품 ID 목록 + 목적 국가 코드 ➔ Pass/Warn/Danger 판정)
  - `POST /api/v1/customs-card/generate` (판정 결과 기반 영문 증빙 카드 데이터 생성)

### 2) 데이터 모델 초안

- `Medications` (id, item_seq(품목기준코드), name_kr, name_en, manufacturer, atc_code)
- `Ingredients` (id, inn_name(국제성분명), cas_no, standard_name_kr)
- `Medication_Ingredients` (medication_id, ingredient_id, dosage_mg)
- `Country_Regulations` (id, country_code, ingredient_id, regulation_level [PASS/WARN/DANGER], threshold_dosage, required_documents, source_law_url)
