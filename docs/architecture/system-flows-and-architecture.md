# 약과(Yakgwa) 유저 플로우 및 FE · BE · AI 전체 동작 구조

기준 시점: 2026-12-10 (`main` 커밋 `35d79dd`, PR #463~#486 반영)

이 문서는 실제 저장소 코드(`fe/`, `be/`, `ai/`, `contracts/`, `data/policies/`, `infra/`)를 바탕으로 여행자·관리자 **유저 플로우**와 **FE · BE · AI 전체 동작 구조**를 Mermaid 다이어그램으로 정리합니다. 용어는 [`GLOSSARY.md`](../../GLOSSARY.md)를 따릅니다.

---

## 목차

1. [전체 시스템 아키텍처 (End-to-End)](#1-전체-시스템-아키텍처-end-to-end)
2. [유저 플로우 (User Flow)](#2-유저-플로우-user-flow)
   - [2.1 여행자 의약품 반입 판정 전체 플로우](#21-여행자-의약품-반입-판정-전체-플로우)
   - [2.2 최초 판정 · 추가 질문 · 판정 세션 409 재판정 시퀀스](#22-최초-판정--추가-질문--판정-세션-409-재판정-시퀀스)
   - [2.3 유지보수 실행 확인 및 HITL 승인·반영 플로우](#23-유지보수-실행-확인-및-hitl-승인반영-플로우)
3. [프런트엔드 동작 구조 (`fe/`)](#3-프런트엔드-동작-구조-fe)
4. [백엔드 동작 구조 (`be/`)](#4-백엔드-동작-구조-be)
   - [4.1 레이어 아키텍처 및 의존 방향](#41-레이어-아키텍처-및-의존-방향)
   - [4.2 결정론적 판단 엔진 파이프라인 (`be/src/policies/`)](#42-결정론적-판단-엔진-파이프라인-besrcpolicies)
   - [4.3 정책 적재 및 공유 계약 생성 파이프라인](#43-정책-적재-및-공유-계약-생성-파이프라인)
5. [AI 유지보수 하네스 동작 구조 (`ai/`)](#5-ai-유지보수-하네스-동작-구조-ai)
   - [5.1 BE–AI 유지보수 실행 및 알림·산출물 저장 시퀀스](#51-beai-유지보수-실행-및-알림산출물-저장-시퀀스)
   - [5.2 변경 점검기 및 출처 점검 내역 파이프라인 (`ai/checker/`)](#52-변경-점검기-및-출처-점검-내역-파이프라인-aichecker)
   - [5.3 실제 BE 대상 로직 분류 · 패치 · 연구 · 격리 검증 · 독립 정답 파이프라인 (`ai/patcher/backend.py`)](#53-실제-be-대상-로직-분류--패치--연구--격리-검증--독립-정답-파이프라인-aipatcherbackendpy)
   - [5.4 유지보수 실행 상태 머신 및 승인 가능(`approvable`) 경계](#54-유지보수-실행-상태-머신-및-승인-가능approvable-경계)

---

## 1. 전체 시스템 아키텍처 (End-to-End)

약과는 **사용자 판정 요청(결정론적 판단 엔진)**과 **외부 규정 변경 대응(Agentic AI 유지보수 하네스)**을 완전히 분리합니다. 여행자 요청에는 LLM을 호출하지 않으며, AI는 운영 MySQL에 직접 쓰지 않고 표준 로직 유형 분류·격리 Docker 검증·독립 정답 관문과 사람 승인을 거친 수정안만 제안합니다.

```mermaid
flowchart TD
    Traveler["여행자"] --> Nginx["Nginx Reverse Proxy (infra/nginx)"]
    Admin["관리자 · 시연자"] --> Nginx

    Nginx --> FE["Frontend (fe/ · React + TS + Vite)"]
    Nginx --> BE["Backend API (be/ · Express + TS + Zod)"]

    subgraph BE_Core["Backend (be/)"]
        BE --> Services["애플리케이션 (be/src/services/)"]
        Services --> Engine["결정론적 판단 엔진 (be/src/policies/ · classify → verdict → combine)"]
        Services --> Repo["데이터 접근 (be/src/repositories/ · Prisma)"]
        Services --> HarnessClient["하네스 HTTP 클라이언트 (be/src/clients/)"]
    end

    Repo --> MainDB[("MySQL 단일 DB · 57개 테이블 (PolicyRelease · Catalog · History · Session · JpReference · MaintenanceRun)")]

    GitSSOT[("Git 정책 정본 (data/policies/ · 규정 44 · 출처 30 · 참조/설계 38)")] -->|db:load:policies| MainDB
    CatalogCSV[("식약처 정규화 CSV (data-pipeline/ · db:import:mfds)")] --> MainDB
    BE -->|contracts:generate| Contracts["공유 계약 생성물 8개 (contracts/)"]
    Contracts -.->|TS 타입 생성| FE
    Contracts -.->|JSON Schema · capability · source catalog| AI_API

    subgraph AI_Core["AI Maintenance Harness (ai/ · Python + FastAPI · 실제 BE 전용)"]
        AI_API["유지보수 실행 API (ai/api/app.py · x-internal-token)"] --> Worker["실행 프로세스 (ai/api/worker.py)"]
        Worker --> Checker["변경 점검기 · 출처 점검 내역 (ai/checker/)"]
        Worker --> BackendHarness["실제 BE 하네스 · 로직 계획 (ai/patcher/backend.py · logic_plan.py)"]
        BackendHarness --> Researcher["연구 에이전트 (ai/researcher/ · 선택)"]
        Checker --> LLM["공용 LLM 클라이언트 (ai/llm/ · NVIDIA/OpenRouter/OpenAI)"]
        Researcher --> LLM
        Worker --> Notifier["내부 알림 전송 (ai/api/notify.py)"]
    end

    Official["공식 기관 출처 (MHLW · NCD 웹 4 + PDF 2)"] --> Checker
    HarnessClient <-->|내부 HTTP · x-internal-token| AI_API
    Notifier -->|POST /internal/maintenance-runs/notifications| BE

    BackendHarness --> Sandbox["일회용 Docker 샌드박스 (yakgwa-repo-runner · 네트워크/비밀값 차단)"]
    Sandbox -->|"포맷 · Prisma · tsc · parsePolicyFiles · test:policy · RepoSimulator · 독립 정답"| BackendHarness
    Sandbox -.->|기준 커밋 사본 읽기| GitSSOT
```

---

## 2. 유저 플로우 (User Flow)

### 2.1 여행자 의약품 반입 판정 전체 플로우

여행자는 메인(`/`)에서 도착국을 고르고 의약품을 담아 반입 가능 여부를 조회합니다. 추가 질문에 답하거나 조회 기록(`/history`)에서 과거 스냅샷을 다시 열고 최신 정책 버전으로 재조회할 수 있으며, 하단 **점검**(`/maintenance`) 메뉴에서 AI 규정 유지보수 실행 내역을 확인할 수 있습니다.

```mermaid
flowchart TD
    Start(["웹 접속 (fe/)"]) --> Main["메인 화면 (/) · TripTicket + 검색"]

    Main --> NavHistory["하단 메뉴: 기록 (/history)"]
    Main --> NavGuide["하단 메뉴: 안내 (/guide)"]
    Main --> NavMaint["하단 메뉴: 점검 (/maintenance)"]

    Main --> SelectCountry["1. 도착 국가 선택 (GET /api/countries)"]
    SelectCountry --> SearchMed["2. 의약품 검색 (GET /api/medications?q=...)"]
    SearchMed --> ViewDetail{"상세 정보 확인?"}
    ViewDetail -->|예| DetailModal["의약품 상세 모달 (GET /api/medications/:id)"]
    DetailModal --> AddMed["3. 약 담기 및 소지 수량·단위 입력"]
    ViewDetail -->|아니오| AddMed

    Main --> RecentRestore["최근 검색 2건에서 선택 복원 (GET /api/assessments/history/:id)"]
    RecentRestore --> AddMed

    AddMed --> Submit["4. 조회 실행 (POST /api/assessments)"]
    Submit --> Report["판정 결과 화면 (AssessmentReport)"]

    Report --> CheckBanner["적용 범위·판정 한계 배너 (ScopeBanner) 확인"]
    CheckBanner --> CheckStatus["품목별 4단계 상태 · 필요 절차 4종 · 원문 인용 근거 · 성분별 총량 확인"]
    CheckStatus --> HasQuestion{"추가 질문 (AWAITING_ANSWER) 존재?"}

    HasQuestion -->|예| AnswerQ["품목별·여행 전체 추가 질문 응답 (quantity / boolean / enum / date / 모름)"]
    AnswerQ --> Resubmit["판정 세션(sessionId)으로 재판정 (POST /api/assessments)"]
    Resubmit --> ConflictCheck{"응답 상태 코드"}
    ConflictCheck -->|"200 OK"| Report
    ConflictCheck -->|"409 정책 변경 또는 세션 만료"| AutoReassess["안내 배너·토스트 표시 후 새 세션으로 자동 재판정"]
    AutoReassess --> Report

    HasQuestion -->|아니오| Done(["결과 확인 완료 · 필요 시 초기화 후 재조회"])

    NavHistory --> HistoryList["이전 조회 목록 (GET /api/assessments/history · 커서 페이징)"]
    HistoryList --> OpenSnap["스냅샷 보기 (당시 정책 버전 결과 열람)"]
    HistoryList --> ReassessLatest["최신 기준으로 다시 조회 (POST /api/assessments)"]
    HistoryList --> DeleteHist["확인 후 기록 삭제 (DELETE /api/assessments/history/:id)"]
    ReassessLatest --> Report
```

### 2.2 최초 판정 · 추가 질문 · 판정 세션 409 재판정 시퀀스

`POST /api/assessments`는 브라우저 세션 쿠키(`yakgwa.sid`, 30일)로 조회 기록을 묶고, 서버가 발급한 판정 세션(`sessionId`, 24시간, ADR-0010)으로 추가 질문 응답 중 정책 버전을 고정합니다.

```mermaid
sequenceDiagram
    actor User as 여행자
    participant FE as MainPage / useAssessment (fe/)
    participant Route as assessments.route.ts (be/)
    participant Svc as services/assessment.ts (be/)
    participant Engine as policies/assessment.ts (be/)
    participant DB as MySQL (단일 앱 DB)

    User->>FE: 도착국·약 목록·수량 입력 후 조회 클릭
    FE->>Route: POST /api/assessments (destination, medications)
    Route->>Route: Zod strictObject + Input Registry 답변 검증
    Route->>Svc: createAssessment(input, browserSessionId)
    Svc->>DB: 활성 PolicyRelease + 품목·규정·성분 분류 조회
    Svc->>Engine: assessSelection(medications, answers)
    Engine-->>Svc: 4단계 상태, 필요 절차, 원문 인용 근거, 성분 총량, 추가 질문, coverage
    Svc->>DB: JudgementSession 생성(24h 만료) + AssessmentHistory 저장
    Svc-->>DB: DebugTrace 비동기 기록 (events_json 포함)
    Svc-->>Route: 200 OK (sessionId, historyId, 결과)
    Route-->>FE: Set-Cookie yakgwa.sid + 판정 결과 JSON
    FE-->>User: 적용 범위 배너 · 품목 카드 · 필요 절차 · 추가 질문 표시

    User->>FE: 추가 질문 응답 (값 입력 또는 모름 선택)
    FE->>Route: POST /api/assessments (destination, medications, answers, sessionId)
    Route->>Svc: createAssessment(input + sessionId)
    Svc->>DB: JudgementSession 조회 및 활성 PolicyRelease 비교

    alt 세션 유효하고 활성 정책 버전 동일
        Svc->>Engine: 세션이 발급한 질문 답만 반영해 재판정
        Engine-->>Svc: 갱신된 판정 결과
        Svc->>DB: JudgementSession 갱신 + 새 AssessmentHistory 저장
        Svc-->>FE: 200 OK (갱신 결과)
        FE-->>User: 판정 상태·필요 절차·다음 행동 갱신 표시
    else 409 POLICY_VERSION_CHANGED 또는 JUDGEMENT_SESSION_EXPIRED
        Svc-->>FE: 409 Conflict (activePolicyVersion 포함)
        FE->>FE: ReassessingWarning 표시 후 sessionId 제외하고 자동 재요청
        FE->>Route: POST /api/assessments (destination, medications, answers)
        Route->>Svc: 새 활성 정책 버전으로 새 JudgementSession 발급
        Svc-->>FE: 200 OK (새 sessionId + 새 결과)
        FE->>FE: 새 결과에 없는 이전 질문 답 정리 + 새 질문 강조
        FE-->>User: ReassessedToast 안내 및 최신 결과 표시
    end
```

### 2.3 유지보수 실행 확인 및 HITL 승인·반영 플로우

현재 웹에는 하단 **점검** 메뉴로 이동하는 **읽기 전용 시연 화면(`/maintenance`, `/maintenance/:runId`)**이 구현되어 있으며, 향후 목표 관리자 승인·반영·복구 흐름(ADR-0005)은 점선으로 구분합니다.

```mermaid
flowchart TD
    AdminStart(["관리자 · 시연자 접속 (/maintenance)"]) --> RunList["유지보수 실행 목록 (GET /api/maintenance-runs · 반영 방식 배지 · 폴링)"]
    RunList --> RunDetail["실행 상세 (/maintenance/:runId · GET /api/maintenance-runs/:runId)"]

    RunDetail --> StatusCheck{"실행 상태 (status)"}
    StatusCheck -->|"QUEUED / RUNNING"| Polling["단계별 진행 기록(events) 실시간 폴링"]
    Polling --> RunDetail

    StatusCheck -->|ERROR| ShowError["실행 오류 사유(errorMessage) 확인"]
    StatusCheck -->|DONE| ShowChecks["출처 점검 내역 (SourceChecks · WordDiff · 버전 라벨 · 번역 · 분류 이유)"]
    ShowChecks --> HasProposal{"수정안 버전(proposals) 존재?"}

    HasProposal -->|"아니오 (NO_CHANGE / ESCALATED)"| ShowReport["변경 보고서(reportText) 확인"]
    HasProposal -->|"예 (VALIDATED / FAILED)"| ProposalView["수정안 상세 (RunProposal)"]

    ProposalView --> Evidence["공식 근거 · 공식 출처 링크 · 원문 스냅샷 열람 (GET /api/maintenance-runs/:runId/snapshots/:sha256)"]
    ProposalView --> DiffView["정책 파일 diff · 대표 입력 판정 영향(impact) · 독립 정답(groundTruth) 확인"]
    ProposalView --> Attempts["검증 시도(validationAttempts) · 재검증 연결(revalidates / revalidatedByRunIds) 이동"]

    Attempts -.->|"향후 HITL 목표 (ADR-0005 · 미구현)"| Gate{"승인 가능(approvable) 여부"}
    Gate -.->|true| ApproveOrReject["관리자 인증 후 승인 또는 반려 (ReviewDecision)"]
    ApproveOrReject -.->|승인| DeployJob["별도 반영 작업 (GitHub PR · CI · 머지 · db:load:policies · 실패 시 복구)"]
    Gate -.->|기준 커밋 변경 시| Revalidate["모델 없이 재검증 실행 (input.kind: revalidation)"]
```

---

## 3. 프런트엔드 동작 구조 (`fe/`)

React + TypeScript + Vite 기반 SPA로, `App.tsx`의 라우트에서 페이지 ➔ `features/*` 훅 ➔ `api/client.ts` 및 BE 생성 계약(`contracts/assessment.generated.ts`)으로 단방향 흐름을 유지합니다.

```mermaid
flowchart TD
    Entry["main.tsx -> App.tsx (React Router)"] --> Header["SiteHeader"]
    Entry --> Nav["PageNavigation (하단 4개 메뉴: / · /history · /guide · /maintenance)"]
    Entry --> Routes["Routes"]

    subgraph Pages["페이지 (fe/src/pages/)"]
        Routes --> MainPage["MainPage (/)"]
        Routes --> HistoryPage["HistoryPage (/history)"]
        Routes --> MaintListPage["MaintenanceRunsPage (/maintenance)"]
        Routes --> MaintDetailPage["MaintenanceRunPage (/maintenance/:runId)"]
        Routes --> GuidePage["GuidePage (/guide · /info 리다이렉트)"]
    end

    subgraph Features["상태 · 비동기 훅 (fe/src/features/)"]
        MainPage --> UseCountries["useCountries"]
        MainPage --> UseMedSearch["useMedicationSearch (restoreGeneration 경쟁 방지)"]
        MainPage --> UseAssess["useAssessment (sessionId · 409 자동 재판정 · clearError)"]
        MainPage --> UseHistList["useHistoryList"]
        HistoryPage --> UseHistList
        HistoryPage --> HistDetail["historyDetail (스냅샷 · 재조회 · 삭제)"]
        MainPage --> HistDetail
        MaintListPage --> MaintFmt["maintenance/format.ts · types.ts"]
        MaintDetailPage --> MaintFmt
    end

    subgraph Components["주요 UI 컴포넌트 (fe/src/components/)"]
        MainPage --> TripTicket["TripTicket (CountrySelect · 최근 2건)"]
        MainPage --> MedSearch["MedicationSearch · MedicationList"]
        MainPage --> MedModal["MedicationDetailsModal"]
        MainPage --> AssessReport["AssessmentReport (ScopeBanner · 필요 절차 · FollowUpQuestion · followUpFields · IngredientTotals · ReassessmentNotice)"]
        HistoryPage --> AssessReport
        MaintListPage --> RunBadge["RunOutcomeBadge"]
        MaintDetailPage --> RunBadge
        MaintDetailPage --> SourceChecksComp["SourceChecks (출처별 버전 · WordDiff · 한국어 번역 · 반영 방식)"]
        MaintDetailPage --> RunProposal["RunProposal (근거 · 스냅샷 링크 · diff · 영향 · 검증 · 독립 정답)"]
    end

    subgraph API_Contracts["HTTP · 공유 계약 (fe/src/api/, fe/src/contracts/)"]
        UseCountries --> ApiClient["api/client.ts · useApiGet.ts (AbortController · 조건부 폴링)"]
        UseMedSearch --> ApiClient
        UseAssess --> ApiClient
        UseHistList --> ApiClient
        HistDetail --> ApiClient
        MaintListPage --> ApiClient
        MaintDetailPage --> ApiClient
        MedModal --> ApiClient
        GenTypes["contracts/assessment.generated.ts (contracts:generate 생성)"] -.->|타입 별칭| UseAssess
        GenTypes -.->|타입 별칭| HistDetail
    end

    ApiClient -->|"/api/* (Vite 프록시 또는 Nginx)"| BE_API["Backend Express API"]
```

---

## 4. 백엔드 동작 구조 (`be/`)

### 4.1 레이어 아키텍처 및 의존 방향

[ADR-0004](../adr/0004-layered-backend-architecture.md)와 [backend-guide.md](./backend-guide.md)에 따라 레이어를 나누며, `be/eslint.config.mjs`와 `be/tests/layer-lint.test.ts`가 import 방향 위반을 자동 차단합니다. 또한 `be/tests/jp-design.test.ts`가 판정 계층의 설계 기록 테이블 접근을 차단합니다(ADR-0017).

```mermaid
flowchart TD
    Boot["server.ts -> loaders/compose-app.ts (조립 · CLI 적재 진입점)"] --> Config["config/ (env.ts · logger.ts)"]
    Boot --> App["app.ts (Express 앱 · helmet · requestLog · noStore · errorResponse)"]
    Boot --> Cleanup["loaders/judgement-session-cleanup.ts (만료 판정 세션 주기 정리)"]

    subgraph Presentation["표현 레이어 (api/ · dto/ · middlewares/)"]
        App --> OpenAPI["GET /openapi.json · /api-docs (api/openapi.ts)"]
        App --> HealthRoute["health.route.ts (/health · /internal/health*)"]
        App --> CountryRoute["countries.route.ts (GET /api/countries)"]
        App --> MedRoute["medications.route.ts (GET /api/medications*)"]
        App --> AssessRoute["assessments.route.ts (POST /api/assessments)"]
        App --> HistRoute["assessment-history.route.ts (GET/DELETE /api/assessments/history*)"]
        App --> MaintNotifRoute["maintenance-notification.route.ts (POST /internal/maintenance-runs/notifications)"]
        App --> MaintViewRoute["maintenance-run-view.route.ts (GET /api/maintenance-runs*)"]
        AssessRoute --> DTO["dto/ (Zod 요청·응답 스키마 · 계약 원본)"]
        MedRoute --> DTO
        HistRoute --> DTO
        MaintViewRoute --> DTO
        MaintNotifRoute --> InternalAuth["middlewares/internal-token.ts (x-internal-token)"]
        HealthRoute --> InternalAuth
        AssessRoute --> SessionMW["loaders/assessment-session.ts (yakgwa.sid 쿠키)"]
        HistRoute --> SessionMW
    end

    subgraph Application["애플리케이션 레이어 (services/)"]
        HealthRoute --> ConnSvc["connection-health.ts"]
        CountryRoute --> CatalogSvc["policy-catalog.ts"]
        MedRoute --> CatalogSvc
        AssessRoute --> AssessSvc["assessment.ts (세션 검증 · 판정 · 이력 · 디버깅 조율)"]
        HistRoute --> HistSvc["assessment-history.ts (스냅샷 조회 · 삭제)"]
        MaintNotifRoute --> MaintRunSvc["maintenance-run.ts (실행 동기화 · 산출물·출처 점검 검증/저장)"]
        MaintViewRoute --> MaintViewSvc["maintenance-run-view.ts (시연 조회 · 출처 점검 요약 · 스냅샷 중계)"]
    end

    subgraph Domain["도메인 레이어 (policies/ · entity/ · 순수 함수, Express/Prisma 금지)"]
        AssessSvc --> Policies["policies/ (성분 분류 · 8종 규칙 handler · Input Registry · coverage · scope)"]
        CatalogSvc --> MedDetailPolicy["policies/medication-detail.ts"]
        Policies --> Entity["entity/ (도메인 모델 · decision-status · evidence-quote · assessment-input)"]
    end

    subgraph DataAccess["데이터 접근 레이어 (repositories/ · clients/)"]
        CatalogSvc --> MysqlRepo["repositories/mysql.ts (Prisma 본 DB)"]
        AssessSvc --> MysqlRepo
        HistSvc --> MysqlRepo
        HistSvc --> DebugRepo["repositories/debug.ts (DebugTrace 비동기 기록)"]
        MaintRunSvc --> PolicyOpsRepo["repositories/policy-operations.ts (실행 직렬화 · 수정안·출처 점검 저장)"]
        MaintRunSvc --> HarnessClient["clients/maintenance-harness.ts (AI HTTP)"]
        MaintViewSvc --> MysqlRepo
        MaintViewSvc --> HarnessClient
        ConnSvc --> MysqlRepo
        ConnSvc --> HarnessClient
    end

    MysqlRepo --> MainDB[("MySQL 단일 DB (57개 테이블)")]
    PolicyOpsRepo --> MainDB
    DebugRepo --> MainDB
    HarnessClient --> AI_HTTP["AI Maintenance API (FastAPI)"]
```

### 4.2 결정론적 판단 엔진 파이프라인 (`be/src/policies/`)

판단 엔진은 외부 I/O 없이 순수 함수(`assessSelection`)로 **`classify → verdict → combine`** 3단계로 동작하며, 근거가 부족하거나 분류 불가·해석 필요·지원 범위 밖 조건은 보수적으로 `UNKNOWN`을 반환합니다.

```mermaid
flowchart LR
    Input["AssessmentSelection (도착국 · 검토 품목 목록 · 소지 수량 · 답변)"] --> Classify["1. 성분 분류 단계 (classify.ts · WHO INN → 규제 분류 코드 N/P/S/SRM/C/O/DS/NOT_LISTED)"]
    Input --> Totals["2. 성분별 총량 집계 (ingredient-totals.ts)"]
    Input --> Filter["3. 적용 규정 필터링 (효력 기간 reviewedOn + targetType 4종: ALL / MEDICATION_CLASS / INGREDIENTS / DESTINATION_CLASS)"]

    Classify --> Dispatch["4. 규칙 유형별 handler 실행 (rule-handlers.ts)"]
    Totals --> Dispatch
    Filter --> Dispatch

    subgraph Handlers["8종 규칙 handler (be/src/policies/)"]
        H1["prohibited (무조건 금지)"]
        H2["approval_required (사전 승인·서류 + 필요 절차 선언)"]
        H3["no_restriction_found (제한 미발견)"]
        H4["requires_review (사례별 판단 보류)"]
        H5["quantity_limit (성분 총량 한도 · INGREDIENTS 전용)"]
        H6["concentration_limit (함유 비율 상한 · 유리 염기/표시 염 계산)"]
        H7["days_supply_limit (며칠분 한도 · 외용제/허가 성분 제외 · 경계 보류 · 추가 질문)"]
        H8["count_limit (외용제 개수 한도 24개 · dosageForms 대조)"]
    end

    Dispatch --> Handlers
    Handlers --> MissingHandler{"미등록 ruleType 또는 데이터 누락?"}
    MissingHandler -->|예| UnknownRule["해당 기준만 UNKNOWN (다른 기준 판정 유지)"]
    MissingHandler -->|아니오| RuleResult["기준별 판정 + 필요 절차 + ingredientDecisions + FollowUpQuestion"]

    UnknownRule --> Aggregate["5. 결합 단계 (combine): 상태 우선순위 (PROHIBITED -> UNKNOWN -> APPROVAL_REQUIRED -> NO_RESTRICTION_FOUND) + 분류 불가 방어"]
    RuleResult --> Aggregate

    Aggregate --> Guard["6. 미검토 성분 방어 + 필요 절차 정리 (PROHIBITED 시 절차 비움 · 긴급도 순 대표 nextAction 선택)"]
    Guard --> Output["7. 최종 응답 조합 (4단계 상태 · 필요 절차 · 원문 인용 근거 · coverage · scope · disclaimer)"]
```

### 4.3 정책 적재 및 공유 계약 생성 파이프라인

정책 원본과 API·규정 계약은 각각 단일 진실 원천(Git `data/policies/`, BE Zod 스키마)에서 결정론적으로 적재·생성됩니다.

```mermaid
flowchart LR
    subgraph PolicyLoad["정책 적재 흐름 (ADR-0006 · 0014 · 0015 · 0016 · 0017)"]
        KoreaCSV["식약처 정규화 CSV 4종 (약 42,677 품목)"] --> MfdsImport["db:import:mfds / korea_catalog.py"]
        MfdsImport --> CatDB[("CatalogImport · CatalogEntry · CatalogEntryIngredient")]
        GitCommit["Git 커밋의 data/policies/ (release · sources 30 · medications 7 · regulations 44 · ingredient-groups 7 · ingredient-classifications · ingredient-links · jp-reference 38)"] --> Loader["be/src/loaders/load-policies.ts (Zod 검증 · 원문 인용 대조 · 카탈로그 대조 · SHA-256)"]
        CatDB --> Loader
        Loader -->|Prisma 단일 트랜잭션| RelDB[("PolicyRelease · MedicationVersion · RegulationVersion · JpReferenceSet(38 테이블)")]
    end

    subgraph ContractGen["공유 계약 생성 흐름 (ADR-0009 · ADR-0011)"]
        BeDto["be/src/dto/ (판정 · Delta v2 Zod)"] --> GenBE["pnpm --dir be run contracts:generate"]
        BeHandlers["be/src/policies/rule-handlers.ts (8종 handler)"] --> GenBE
        BeSources["data/policies/sources/*.json (30개 출처)"] --> GenBE
        GenBE --> OutAssess["contracts/assessment/*.schema.json"]
        GenBE --> OutDelta["contracts/regulation/delta.schema.json"]
        GenBE --> OutCap["contracts/capabilities/rule-types.json"]
        GenBE --> OutSrc["contracts/source/{record.schema.json, catalog.json}"]
        OutAssess --> GenFE["pnpm --dir fe run contracts:generate -> fe/src/contracts/assessment.generated.ts"]
        OutDelta --> AIConsume["AI 하네스 (ai/checker · ai/core · ai/patcher · ai/researcher)"]
        OutCap --> AIConsume
        OutSrc --> AIConsume
    end
```

---

## 5. AI 유지보수 하네스 동작 구조 (`ai/`)

현재 저장소의 AI 유지보수 하네스는 운영 요청(`purpose: operation`)과 시연 요청(`purpose: demo`) 모두 **실제 BE 대상(`target: backend`) 전용**으로 실행합니다. 과거 데모 판단 엔진(`ai/demo-target/`)과 코드 패치 시나리오 CLI는 은퇴하여 `legacy-demo-before-415` 태그에 보존되어 있습니다.

### 5.1 BE–AI 유지보수 실행 및 알림·산출물 저장 시퀀스

BE가 트랜잭션 행 잠금(`SELECT ... FOR UPDATE`)과 진행 상태 확인으로 동시 실행을 막은 뒤 실행을 시작하면, AI는 별도 worker 프로세스에서 하네스를 돌리고 상태 전환마다 BE 내부 알림 경로로 신호만 보냅니다. BE는 신호를 받거나 누락 시 직접 조회해 산출물(`/report`, `/source-checks`, `/proposal`, `/diff`, 미보유 스냅샷)을 해시 검증한 뒤 MySQL에 저장합니다.

```mermaid
sequenceDiagram
    participant BESvc as services/maintenance-run.ts (be/)
    participant DB as MySQL (MaintenanceRun · ChangeProposalVersion)
    participant AIAPI as api/app.py + runs.py (ai/)
    participant Worker as api/worker.py (별도 프로세스)
    participant Notify as api/notify.py (RunNotifier 스레드)
    participant NotifRoute as maintenance-notification.route.ts (be/)

    BESvc->>DB: 진행 중 실행 확인(FOR UPDATE) + MaintenanceRun(QUEUED) 생성
    BESvc->>AIAPI: POST /runs (x-internal-token, run_id, purpose, target: backend, base_release, base_commit, input)
    AIAPI->>AIAPI: PatchRequest JSON Schema + plan_request 검증
    alt 409 Busy/Duplicate 또는 422 계약·입력 위반
        AIAPI-->>BESvc: 409 / 422 오류
        BESvc->>DB: MaintenanceRun(ERROR) 기록 및 잠금 해제
    else 202 Accepted
        AIAPI->>Worker: 서브프로세스 실행 (python -m api.worker)
        AIAPI-->>BESvc: 202 Accepted (QUEUED)
        Notify->>NotifRoute: POST /internal/maintenance-runs/notifications ({run_id, status})
        NotifRoute->>BESvc: maintenanceRuns.sync(run_id)
        BESvc->>AIAPI: GET /runs/{run_id}
        AIAPI-->>BESvc: 현재 status · stage · events
        BESvc->>DB: 상태 · 단계 이벤트 순번별 저장

        loop 단계 전환마다 (CHECKING_SOURCES -> RESEARCHING -> DATA_PATCH -> VALIDATING -> EVALUATING -> DONE/ERROR)
            Worker->>Worker: events.jsonl 및 산출물 기록
            Notify->>NotifRoute: POST /internal/maintenance-runs/notifications ({run_id, status})
            NotifRoute->>BESvc: maintenanceRuns.sync(run_id)
            BESvc->>AIAPI: GET /runs/{run_id}
            BESvc->>DB: 진행 이벤트 갱신
        end

        Note over BESvc,AIAPI: 실행이 DONE으로 끝나면 BE가 산출물·출처 점검 내역까지 회수·검증 (#388)
        BESvc->>AIAPI: GET /runs/{run_id}/report 및 /source-checks
        opt 실행 결과가 VALIDATED 또는 FAILED
            BESvc->>AIAPI: GET /runs/{run_id}/proposal 및 /diff
            BESvc->>DB: BE 미보유 원문 스냅샷 해시 대조 (checkSnapshots)
            BESvc->>AIAPI: GET /snapshots/{sha256} (미보유 원문만 다운로드)
            BESvc->>BESvc: diff SHA-256 · 원문 SHA-256 · 계약 무결성 검증
            BESvc->>DB: ChangeProposalVersion(validations_json) + MaintenanceRun(source_checks_json · snapshots_json) + SourceSnapshot 저장
        end
    end
```

### 5.2 변경 점검기 및 출처 점검 내역 파이프라인 (`ai/checker/`)

`ai/checker/`는 BE가 소유한 공식 출처 목록과 기준 커밋의 정책·capability를 읽어 변경 구간만 LLM에 분류시키고, 코드 기반 사후 검증으로 누락과 할루시네이션을 막으며, 운영자 화면용 출처 점검 내역(`source-checks.json`)도 함께 생성합니다.

```mermaid
flowchart TD
    Catalog["contracts/source/catalog.json (BE 출처 ID · ADR-0011)"] --> Select["수집 대상 선택 (ai/checker/sources.toml · 일본 웹 4 + PDF 2)"]
    Select --> Mode{"수집 모드 (YAKGWA_COLLECT_MODE / replay_case)"}
    Mode -->|live| Fetch["공식 URL 수집 (fetch.py)"]
    Mode -->|replay| Replay["로컬 보관본 재생 (replay.py · replay_cases.toml)"]

    Fetch --> Store["원문 스냅샷 저장 · SHA-256 (store.py)"]
    Replay --> Store

    Store --> Diff["이전 스냅샷과 비교: HTML 줄 비교(normalize/diff.py) · PDF 표 행 비교(tables/rowdiff.py)"]
    Diff --> Compare["기준 커밋 data/policies/ 전체 기존 규정과 대조 (compare.py · #412)"]

    Compare --> Cap["기준 커밋 contracts/capabilities/rule-types.json 로드 (#413)"]
    Cap --> TriageLLM["바뀐 구간만 LLM 분류 (ai/llm/ LlmSettings · NVIDIA/OpenRouter/OpenAI · MAX_COST_USD · prompts/triage_system.txt)"]

    TriageLLM --> Verify["결정론적 사후 검증 (triage.verify)"]
    Verify --> GuardCheck{"안전장치 위반? (원문 미일치 · 규칙 삭제 · LLM_INCONSISTENT · NUMBERS_CHANGED · RULE_TERMS_CHANGED · 한도 초과)"}
    GuardCheck -->|"예"| NeedsReview["needs_review (사람 확인 필요)"]
    GuardCheck -->|"아니오 (NOT_IN_ENGINE)"| NeedsReview
    GuardCheck -->|"아니오 (유효 변경)"| Changes["changes (규칙 변경 후보)"]
    GuardCheck -->|"아니오 (잡음 판정)"| Sampling["llm_dismissed + 확인용 표본 표시 (sampling.py · sample: true)"]

    NeedsReview --> CheckResult["CheckResult JSON + source_alerts"]
    Changes --> CheckResult
    Sampling --> CheckResult
    CheckResult --> SourceChecksOut["출처 점검 내역 생성 (checker/source_checks.py -> source-checks.json · 한국어 번역·분류 이유·반영 방식)"]
```

### 5.3 실제 BE 대상 로직 분류 · 패치 · 연구 · 격리 검증 · 독립 정답 파이프라인 (`ai/patcher/backend.py`)

`BackendHarness`는 기준 커밋 사본 위에서 입력 4종을 처리하며, 일본 설계 기록(`data/policies/jp-reference/`) 기반의 표준 로직 유형 갈래 분류(`logic_plan.py`)와 실제 BE 독립 정답 평가(`truth.py`)를 거쳐 승인 가능한 `DATA` 수정안과 PR 본문(`pr-body.md`)을 생성합니다.

```mermaid
flowchart TD
    Req["유지보수 실행 요청 (target: backend · purpose: operation | demo)"] --> Prep["기준 커밋(base_commit) Git 사본 추출 및 지문 계산 (core/target.py)"]
    Prep --> Branch{"input.kind 분기"}

    Branch -->|official_sources| OfficialCollect["공식 출처 수집·점검 (patcher/official.py -> CheckResult + source-checks.json)"]
    OfficialCollect --> LogicPlan["표준 로직 유형 갈래 분류 (patcher/logic_plan.py · #462 · ADR-0017)"]
    Branch -->|check_result| LogicPlan

    LogicPlan --> PlanBranch{"로직 갈래 (DATA / CODE / HUMAN)"}
    PlanBranch -->|"HUMAN (해석 결정 묶임 · out_of_scope · 인용 미검증)"| EscalateItem["사람 확인 필요 (연구 미위임 · 까닭·누락 정보 기록)"]
    PlanBranch -->|"CODE (new_handler · classify_stage · NOT_IN_ENGINE)"| CodeEsc["route: CODE -> 사람 확인 필요 (ESCALATED)"]
    PlanBranch -->|"DATA (existing · existing_extend · 숫자 상한 변경)"| ToDelta["Delta v2 변환 (core/delta_v2.py)"]

    Branch -->|deltas_v2| Admit["항목별 승인 판정 (core/admission.py)"]
    ToDelta --> Admit

    Admit --> AdmitChecks["검사: 계약 · 의미 · 기준 커밋 · 기준 capability(#413) · 시행일 결정(ADR-0012)"]
    AdmitChecks --> RouteDecision{"판정 결과"}

    RouteDecision -->|"기준 capability에 없는 규칙 유형"| CodeEsc
    RouteDecision -->|"의미 실패 또는 미변환 + options.research"| Research["연구 에이전트 (ai/researcher/ · 읽기 전용 도구 9종 · simulate_assessment 포함)"]
    Research --> ResearchOut{"승인 가능한 Delta v2 도출?"}
    ResearchOut -->|"예 (출처 일자 덮어쓰기)"| ApplyDelta["규정·성분군 JSON DATA 패치 적용 (core/delta_apply.py)"]
    ResearchOut -->|"아니오"| EscalateItem
    RouteDecision -->|"의미 실패 (연구 꺼짐)"| EscalateItem
    RouteDecision -->|"승인 가능 DATA"| ApplyDelta

    Branch -->|"revalidation (모델·연구 호출 없음)"| RevalCheck["proposal_hash · 서비스 Git 이력 · 허용 DATA 범위·값 변경 검증 (#409)"]
    RevalCheck --> PatchApply["이전 patch.diff를 새 기준 커밋에 git apply (core/patch_apply.py)"]
    PatchApply -->|충돌| EscalateItem
    PatchApply -->|적용 성공| RepoRunner

    ApplyDelta --> RepoRunner["일회용 Docker 샌드박스 검증 (RepoRunner · yakgwa-repo-runner)"]
    RepoRunner --> RunnerSteps["의존성 대조 -> 서식 -> Prisma generate -> tsc -> parsePolicyFiles -> BE test:policy"]
    RunnerSteps --> ValidCheck{"샌드박스 검증 통과?"}

    ValidCheck -->|실패| ResultFailed["실행 결과: FAILED (수정안 + 변경 보고서)"]
    ValidCheck -->|통과| ImpactOpt{"options.assessment_impact: true?"}
    ImpactOpt -->|예| RepoSim["격리 판정 비교 (RepoSimulator · Shadow Impact Diff)"]
    RepoSim --> TruthGate{"실제 BE 독립 정답 존재? (be/tests/evaluation/ground_truth/backend/)"}
    ImpactOpt -->|아니오| TruthGate

    TruthGate -->|있음| EvalTruth["독립 정답 관문 평가 (patcher/truth.py · EVALUATING · 과소판정 차단 #296)"]
    EvalTruth -->|불일치 발생| ResultFailed
    EvalTruth -->|통과| PrBody["승인 가능 수정안 PR 본문 생성 (patcher/pr_body.py) -> VALIDATED"]
    TruthGate -->|없음| PrBody

    CodeEsc --> NoPatchCheck{"검증 통과 수정안 없음?"}
    EscalateItem --> NoPatchCheck
    NoPatchCheck -->|사람 확인 항목 있음| ResultEsc["실행 결과: ESCALATED (변경 보고서 + logic-plans.json)"]
    NoPatchCheck -->|변경 없음| ResultNoChange["실행 결과: NO_CHANGE (변경 보고서만)"]
```

### 5.4 유지보수 실행 상태 머신 및 승인 가능(`approvable`) 경계

실행 상태(`status`)와 실행 결과(`result`)는 엄격히 구분되며, `approvable: true`는 실제 BE 대상 운영 요청에서 샌드박스 검증과(있을 경우) 독립 정답 관문까지 모두 통과한 수정안에만 부여됩니다.

```mermaid
stateDiagram-v2
    [*] --> QUEUED: POST /runs (202 Accepted)
    QUEUED --> RUNNING: api/worker.py 시작
    QUEUED --> ERROR: 시작 실패 또는 타임아웃

    state RUNNING {
        state input_entry <<choice>>
        [*] --> input_entry
        input_entry --> CHECKING_SOURCES: official_sources
        input_entry --> DATA_PATCH: check_result / deltas_v2 / revalidation
        CHECKING_SOURCES --> RESEARCHING: options.research 활성 및 미해결 항목
        CHECKING_SOURCES --> DATA_PATCH: 로직 분류 · Delta v2 준비 완료
        RESEARCHING --> DATA_PATCH: 연구 결과 정리 완료
        DATA_PATCH --> VALIDATING: DATA 수정안 생성 완료
        VALIDATING --> EVALUATING: 샌드박스 통과 및 독립 정답 존재
    }

    RUNNING --> DONE: 정상 종료 (실행 결과 확정)
    RUNNING --> ERROR: 샌드박스 없음 / 기준 검증 실패 / 15분 초과 / SIGTERM

    state DONE {
        state result_choice <<choice>>
        [*] --> result_choice
        result_choice --> VALIDATED: RepoRunner 및 독립 정답 관문 통과
        result_choice --> FAILED: RepoRunner 또는 독립 정답 실패 (approvable = false)
        result_choice --> ESCALATED: 사람 확인 필요 항목만 존재 (수정안 없음)
        result_choice --> NO_CHANGE: 정책 변경 없음 (수정안 없음)

        state approve_choice <<choice>>
        VALIDATED --> approve_choice
        approve_choice --> ApprovableTrue: purpose = operation 및 target = backend
        approve_choice --> ApprovableFalse: purpose = demo (시연 요청)
    }

    DONE --> [*]
    ERROR --> [*]
```

---

## 참고 문서

- 용어 정의: [`GLOSSARY.md`](../../GLOSSARY.md)
- 백엔드 코드 가이드 · API · ERD: [`backend-guide.md`](./backend-guide.md), [`api-spec.md`](../api-spec.md), [`backend-erd.md`](./backend-erd.md)
- 프런트엔드 가이드: [`fe/README.md`](../../fe/README.md)
- AI 유지보수 시스템 설명 · 계약: [`약과 AI 유지보수 시스템 설명.md`](../explanation/약과%20AI%20유지보수%20시스템%20설명.md), [`contracts/README.md`](../../contracts/README.md)
- 일본 확정 규칙 교체 전후 비교 보고서: [`japan-curated-rules-before-after.md`](../japan-curated-rules-before-after.md)
