# Yakgwa (약과)

> _"해외 갈 때 약 챙기는 일? 약과지!"_

Yakgwa는 해외 출국 시 소지 의약품의 국가별 반출입 규정을 사전에 확인할 수 있는 참고 서비스이자, 외부 의약품 정보·법령 변화에 대응하는 **Agentic AI 기반 규제 유지보수 시스템** 모노레포입니다.

## 핵심 방향

Yakgwa는 **사용자 요청 처리**와 **외부 규정 유지보수**의 책임을 분리합니다.

- **사용자 요청 ➔ 결정론적 판단 엔진 (`be/`):** 사용자의 검색·조건 입력에 대해 LLM을 매번 호출하지 않고, 승인된 정책 데이터(`제품 ➔ WHO INN 성분 ➔ 국가별 규정`)와 순수 함수 기반 정책 코드(`be/src/policies/`)로 일관된 판단 결과와 원문 근거를 반환합니다.
- **규정 변경 대응 ➔ Agentic AI 유지보수 하네스 (`ai/` + `be/`):** 관리자가 웹에서 규정 확인을 시작하면 AI가 정책 수정안을 만들고, 격리 검증을 거쳐 BE에 제출합니다. 웹 승인 후 별도 작업이 GitHub PR 생성부터 CI 확인·머지·서버 배포까지 수행하고, 적용 실패 시 직전 정상 버전으로 복구합니다.

## 서비스 범위 및 법적 면책 고지

> **면책 고지 (Disclaimer):** 본 서비스가 제공하는 판정 결과는 각국 공식 기관 자료를 기반으로 정리한 **사전 확인용 참고 정보**이며, 법적·의학적 자문이나 공식 통관 허가를 보장하지 않습니다. 세관 신고 대행 및 개인별 처방 판단은 지원하지 않으며, 최종 반출입 가능 여부는 출국 전 방문국 세관·보건당국·대사관에 직접 확인해야 합니다.

### MVP 범위

- **대상 사용자:** 한국에서 출발하는 개인 여행자
- **대상 국가:** 일본 우선 구축 후 후보 **4~5개국**(예: 미국, 싱가포르 등)까지 단계적 확장
- **대상 의약품:** 선정한 주요 의약품 10~20종 및 관련 WHO INN 성분
- **핵심 기능:** 의약품 검색 및 조건 입력, 4단계 근거 기반 판단 결과 조회, 공식 문서 수집·변경 감지, Agentic 데이터·정책 코드 패치 및 격리 검증, 관리자 HITL 승인, Baseline 대비 비교 실험

### MVP 제외 범위 (후속 확장)

- 상업적 의약품 수출·국제 배송 및 모든 경유국 포괄 보장
- AI의 운영 DB 직접 수정 및 무승인 배포
- 처방전 멀티모달 OCR 촬영, 영문 통관 증명서 PDF 발급, 여행 패킹함/오프라인 모드, 회원가입, 벡터 DB 및 복잡한 RAG

## 시스템 아키텍처

```mermaid
flowchart TD
    U[사용자 / 관리자] --> N[Nginx Reverse Proxy]
    N --> FE[Frontend · React + TS]
    N --> BE[Backend API · Express + TS]
    BE --> APP[애플리케이션 · be/src/services/]
    APP --> E[결정론적 판단 엔진 · be/src/policies/]
    APP --> REPO[데이터 접근 · Prisma]
    REPO --> DB[(MySQL · 승인된 정책 데이터)]
    S[공식 기관 자료 · 식약처/MHLW/INCB 등] --> AI[AI Maintenance Harness · Python/FastAPI]
    APP -->|관리자 수동 실행 · 내부 HTTP| AI
    AI -->|수정안 검증| W[격리 검증 샌드박스 · 일회용 Docker · ai/runner/]
    W -->|구조화된 성공/실패 피드백| AI
    AI -->|진행 상황 · 변경 보고서| APP
    APP -->|웹 승인 후 반영 요청| P[별도 반영 작업 · GitHub PR/CI/머지 · 배포 및 복구]
    P --> REPO
    P -->|적용·복구 버전으로 재시작| BE
```

### 판정 상태 체계

모든 판단 응답에는 적용 조건, 출처 URL, 확인 일자, 정책 버전, 면책 고지가 함께 포함됩니다.

| 내부 상태 코드         | UI 신호등 매핑              | 의미                                                      |
| ---------------------- | --------------------------- | --------------------------------------------------------- |
| `NO_RESTRICTION_FOUND` | 🟢 확인 범위 내 제한 미발견 | 확인된 공식 기준 내 별도 제한 없음(무조건 통과 보장 아님) |
| `APPROVAL_REQUIRED`    | 🟡 사전 승인·서류 필요      | 영문 처방전·의사 소견서 또는 사전 반입 허가 필요          |
| `PROHIBITED`           | 🔴 반입 금지                | 해당 국가 법령상 반입 불가 성분·조건 해당                 |
| `UNKNOWN`              | 🟡/⚪ 판단 보류 (확인 필요) | 정보 부족 또는 출처 충돌로 자동 확정 불가                 |

## 저장소 구조 및 AI 수정 권한 경계

백엔드의 레이어별 책임과 의존성 방향은 [ADR-0004](docs/adr/0004-layered-backend-architecture.md), 관리자 웹의 승인·배포·복구 흐름은 [ADR-0005](docs/adr/0005-web-policy-release-and-recovery.md)에 정의합니다.

```text
yakgwa/
├── fe/                         # React + TypeScript 프런트엔드 (사용자 판단 UI + 관리자 HITL 검토 UI)
├── be/                         # Node.js + TypeScript + Express + Prisma + Vitest 백엔드
│   ├── src/
│   │   ├── config/             # BE 환경변수 검증
│   │   ├── loaders/            # 서버 의존성 조립
│   │   ├── clients/            # 하네스 HTTP 연결
│   │   ├── app.ts              # Express 앱 생성 및 라우터 등록
│   │   ├── api/                # HTTP 라우트와 컨트롤러
│   │   ├── middlewares/        # 내부 요청 인증
│   │   ├── services/           # 의약품 판단·정책 버전 반영 유스케이스
│   │   ├── repositories/       # Prisma 기반 MySQL 접근 계층
│   │   ├── policies/           # [AI 패치 허용] 순수 결정론적 정책 함수
│   │   └── review/             # 관리자 웹의 유지보수·승인 API
│   └── tests/
│       ├── policies/           # [AI 패치 허용] 정책 단위 테스트
│       └── evaluation/         # [AI 접근 차단] 독립 정답 평가 테스트
├── ai/                         # Python + FastAPI (Agentic 유지보수 하네스 전담)
│   ├── ingestion/              # 공식 문서 수집 · 스냅샷 · Hash Diff
│   ├── harness/                # Workflow 상태 머신 및 Evaluator-Optimizer 루프
│   ├── tools/                  # 문서 비교 · 정책 탐색 · 패치 생성 도구
│   ├── prompts/                # 해석 · 패치 · 원문 대조 Evaluator 프롬프트
│   └── runner/                 # 격리 검증 샌드박스 컨테이너 이미지와 검증 스크립트 (ADR-0007)
├── data/
│   └── policies/               # [AI 패치 허용] Git 추적 선언적 정책 JSON 원본 (승인 시 MySQL 동기화)
├── datasets/
│   └── medication-reference/   # 의약품 참고 데이터 (승인된 정책 원본 아님)
├── fixtures/                   # 과거·신규 규정 비교 실험 자료 (S1~S7)
├── reports/                    # 변경 보고서, 실행 Trace 및 Baseline 비교 평가 기록
├── infra/                      # Docker Compose (로컬 MySQL / 배포 구성) 및 Nginx 설정
├── docs/                       # 서비스 문서, 에이전트 작업 규칙 및 ADR
└── GLOSSARY.md                 # 단일 컨텍스트 도메인 용어집
```

[`datasets/medication-reference/`](datasets/medication-reference/)는 정리된 의약품 참고자료이며, 서비스 판단에 사용하는 승인된 정책 원본이 아닙니다.

| 구분           | 대상 경로 / 자원                                                                                     | AI 권한                                        |
| -------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 패치 제안 허용 | `be/src/policies/`, `be/tests/policies/`, `data/policies/`                                           | 수정안 생성 가능 (격리 검증 샌드박스에서 검증) |
| 접근·수정 차단 | `be/tests/evaluation/`                                                                               | 읽기·수정 모두 차단 (독립 평가 무결성 유지)    |
| 운영·보안 경계 | `be/src/review/`, `ai/runner/`, `ai/patcher/runner.py`, `ai/patcher/target.py`, `infra/`, 운영 MySQL | 직접 쓰기 및 무승인 배포 금지                  |

## 기술 스택

| 영역                   | 기술                                                                         |
| ---------------------- | ---------------------------------------------------------------------------- |
| Frontend (`fe/`)       | React, TypeScript, Vite (`pnpm`)                                             |
| Backend (`be/`)        | Node.js, TypeScript, Express, Zod, Prisma, Vitest (`pnpm`)                   |
| AI Harness (`ai/`)     | Python, FastAPI, Pydantic, LLM Tool Calling, `httpx`, `BeautifulSoup` (`uv`) |
| Database & Policy SSOT | MySQL 8.4 + Git 추적 정책 JSON(`data/policies/`)                             |
| Infra (`infra/`)       | Docker Compose, Nginx Reverse Proxy, AWS EC2 단일 호스트                     |

## 시작하기

현재 저장소는 루트 문서와 로컬 인프라(`infra/`) 기반 세팅 단계입니다. `fe/`, `be/`, `ai/` 애플리케이션 세팅이 완료되면 각 앱 실행 및 테스트 명령을 아래에 추가합니다.

### 사전 요구사항

- Node.js (LTS) 및 `pnpm`
- Python 3.11+ 및 `uv`
- Docker 및 Docker Compose

### 1. 의존성 및 Git Hook 설치

```bash
pnpm install
pnpm setup:git
```

`pnpm install` 실행 시 `husky`의 `pre-commit`(Prettier 포맷 자동 정리)과 `commit-msg`(Conventional Commits 검사) 훅이 자동으로 연결됩니다.

`pnpm setup:git`은 저장소 로컬(`.git/config`)에 팀 표준 Git 동기화 전략(`pull.rebase=true`, `rebase.autoStash=true`, `fetch.prune=true`, `push.autoSetupRemote=true`)을 적용하고 `credential.interactive` 차단을 해제합니다. 현재 브랜치가 원격과 갈라진 경우 자동으로 병합하지 않고 복구 명령만 안내하며, `pnpm check:git`으로 설정 일치 여부를 점검할 수 있습니다. 공유 브랜치에 이미 push된 커밋을 덮어쓰는 force push는 협업 충돌을 유발하므로 피합니다.

### 2. 환경변수 파일 생성

```bash
cp .env.example .env
```

### 3. 로컬 MySQL 실행

```bash
docker compose -f infra/docker-compose.yml --env-file .env up -d --wait mysql
pnpm --filter @yakgwa/be db:migrate
```

`db:migrate`는 `DATABASE_URL`의 DB에 아직 적용하지 않은 Prisma 마이그레이션을 적용합니다. MySQL 사용자·암호·DB 이름·포트는 Compose 설정과 일치시킵니다. 같은 명령을 다시 실행하면 적용된 마이그레이션은 건너뜁니다.

MySQL 컨테이너 상태를 확인하거나 종료하려면 다음 명령을 사용합니다. `down` 이후 같은 Compose 프로젝트로 다시 기동하면 named volume에 스키마와 데이터가 유지됩니다.

```bash
docker compose -f infra/docker-compose.yml ps
docker compose -f infra/docker-compose.yml down
```

### 4. BE 실행 및 연결 확인

Node.js 22.12 이상인 22.x 환경에서 저장소 루트의 `.env`에 BE 설정을 입력한 뒤 실행합니다.

```bash
pnpm --filter @yakgwa/be db:generate
pnpm --filter @yakgwa/be dev
curl -i http://127.0.0.1:3000/health
```

`GET /health`는 Express 기동을 확인합니다. `GET /internal/health`에 로컬 `AI_INTERNAL_TOKEN` 값을 `X-Internal-Token` 헤더로 보내면 Prisma의 MySQL 쿼리와 Agentic 유지보수 하네스의 `GET /health` 호출을 실행합니다. 두 연결이 정상이면 `200`, 하나 이상 실패하면 `503`을 반환합니다. 응답의 `mysql`과 `harness` 값으로 연결 상태를 구분할 수 있습니다. 하네스 기동 후에는 `AI_SERVICE_URL`을 실제 주소로 설정합니다.

```bash
pnpm --filter @yakgwa/be db:validate
pnpm --filter @yakgwa/be typecheck
pnpm --filter @yakgwa/be lint
pnpm --filter @yakgwa/be test
pnpm --filter @yakgwa/be build
pnpm --filter @yakgwa/be test:startup
pnpm --filter @yakgwa/be start
```

실제 MySQL 통합 테스트는 테스트용 DB에 마이그레이션을 적용한 뒤 같은 접속 URL을 `TEST_DATABASE_URL`에 설정해 실행합니다. MySQL 8.4의 로컬 인증을 위해 Prisma 어댑터의 테스트 URL에 `allowPublicKeyRetrieval=true`를 추가할 수 있습니다. BE CI는 MySQL 8.4 서비스로 이 테스트를 실행하며, 하네스 호출은 테스트용 HTTP 서버로 검증합니다.

BE 후속 작업용 의존성도 워크스페이스 설치에 포함됩니다. 로깅은 Pino, 보안 헤더와 요청 제한은 Helmet·express-rate-limit, API 문서는 Zod OpenAPI·Swagger UI를 사용합니다. 카카오 로그인과 세션은 openid-client·express-session·MySQL 세션 저장소, 하네스 공유 계약 검증은 Ajv·ajv-formats, 성분량 계산은 decimal.js를 준비했습니다. HTTP 테스트 보조 도구는 Supertest이며, 테스트 실행은 Vitest가 맡습니다. 런타임 연결은 각 기능에서 구성합니다.

### 5. 포맷 검사 및 정리

```bash
pnpm run format:check
pnpm run format
```

## 실험 및 평가 개요

외부 규정 변화 시나리오(`fixtures/`, S1~S7: 신규 의약품 추가, 허용 기준 변경, 새로운 판단 조건 등장, 정보 부족, 테스트 실패 후 재시도, 공식 자료 충돌, 의미 없는 문서 변경)를 대상으로 아래 방식을 동일 조건에서 비교합니다.

- **Baseline A:** 규칙 기반 자동화
- **Baseline B:** 단일 LLM 호출(추가 탐색·재시도 없음)
- **Proposed:** Agentic AI 유지보수 하네스(추가 탐색·도구 선택·격리 테스트 피드백 재시도)
- **Human Reference:** 수동 유지보수 작업 시간 및 검토 부담 측정

## 문서 및 협업 규칙

- **서비스 문서:** [기획·기술 설계·조사](docs/service/README.md)
- **도메인 용어집:** [GLOSSARY.md](GLOSSARY.md)
- **아키텍처 결정 기록(ADR):** `docs/adr/`
- **이슈 및 Spec 관리:** [GitHub Issues](https://github.com/WooDDANG/yakgwa/issues) · [이슈 트래커 규칙](docs/agents/issue-tracker.md) · [Triage 라벨](docs/agents/triage-labels.md)
- **커밋 규칙:** Conventional Commits를 따르며 타입과 scope는 영문, 설명은 한국어로 작성합니다.
