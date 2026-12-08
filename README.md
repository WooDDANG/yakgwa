# Yakgwa (약과)

> _"해외 갈 때 약 챙기는 일? 약과지!"_

**Yakgwa**는 해외 출국 시 소지 의약품의 국가별 반출입 규정을 사전에 확인할 수 있는 참고 서비스이자, 외부 의약품 정보·법령 변화에 대응하는 **Agentic AI 기반 규제 유지보수 시스템**입니다.

## 왜 이렇게 설계했는가

의약품 반출입 규정은 국가·성분·함량·투약 일수에 따라 달라지고 수시로 개정됩니다. 매 요청마다 LLM에 직접 질의하면 할루시네이션과 일관성 부족 문제가 생기고, 반대로 모든 규정 변경을 사람이 수작업으로 추적하면 유지보수 비용이 급격히 커집니다.

Yakgwa는 **사용자 요청 처리**와 **외부 규정 유지보수**의 책임을 완전히 분리해 이 문제를 해결합니다.

- **사용자 요청 ➔ 결정론적 판단 엔진 (`be/`):** 사용자 검색·조건 입력에 대해 LLM을 호출하지 않고, 승인된 정책 데이터(`제품 ➔ WHO INN 성분 ➔ 국가별 규정`)와 순수 함수 기반 정책 코드(`be/src/policies/`)로 일관된 판정 결과와 원문 근거를 반환합니다.
- **규정 변경 대응 ➔ Agentic AI 유지보수 하네스 (`ai/` + `be/`):** 관리자가 웹에서 규정 확인을 시작하면 AI가 공식 자료 변경을 분석해 데이터·정책 코드 수정안을 작성하고, 일회용 Docker 샌드박스에서 격리 검증을 거친 뒤 보고서를 제출합니다. 웹 승인 이후 별도 반영 작업이 GitHub PR 생성·CI 확인·머지·배포를 수행하며, 적용 실패 시 직전 정상 버전으로 복구합니다.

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

## 주요 기능 및 판정 체계

- **여행자용 반출입 사전 확인:** 한국 출발 여행자를 대상으로 주요 의약품(WHO INN 성분 기준)과 방문국(일본 우선 구축 후 4~5개국 확장) 조건을 입력받아 근거 기반 판정 결과를 제공합니다.
- **관리자용 HITL 규정 유지보수:** 공식 문서 수집·변경 감지 ➔ Agentic 정책 패치 및 격리 검증 ➔ 변경 보고서 검토 및 웹 승인 ➔ 배포·롤백 흐름을 지원합니다.

### 4단계 판정 상태 체계

모든 판정 응답에는 적용 조건, 출처 URL, 확인 일자, 정책 버전, 면책 고지가 함께 포함됩니다.

| 내부 상태 코드         | UI 신호등 매핑              | 의미                                                      |
| ---------------------- | --------------------------- | --------------------------------------------------------- |
| `NO_RESTRICTION_FOUND` | 🟢 확인 범위 내 제한 미발견 | 확인된 공식 기준 내 별도 제한 없음(무조건 통과 보장 아님) |
| `APPROVAL_REQUIRED`    | 🟡 사전 승인·서류 필요      | 영문 처방전·의사 소견서 또는 사전 반입 허가 필요          |
| `PROHIBITED`           | 🔴 반입 금지                | 해당 국가 법령상 반입 불가 성분·조건 해당                 |
| `UNKNOWN`              | 🟡/⚪ 판단 보류 (확인 필요) | 정보 부족 또는 출처 충돌로 자동 확정 불가                 |

## AI 안전성 및 수정 권한 경계

AI가 운영 DB나 평가 테스트를 임의로 훼손하지 못하도록 수정 가능 경로와 차단 경로를 엄격히 분리합니다. 상세 설계는 [ADR-0004](docs/adr/0004-layered-backend-architecture.md)와 [ADR-0005](docs/adr/0005-web-policy-release-and-recovery.md)에 정의합니다.

[`datasets/medication-reference/`](datasets/medication-reference/)는 정리된 의약품 참고자료이며, 서비스 판단에 사용하는 승인된 정책 원본이 아닙니다.

[`data-pipeline/`](data-pipeline/)에서 국내 참고 CSV의 품목·성분 연결을 검사하고, 품목별 카탈로그를 JSONL로 변환하거나 MySQL에 적재할 수 있습니다.

```bash
python3 data-pipeline/korea_catalog.py check
python3 data-pipeline/korea_catalog.py export > /tmp/yakgwa-korea-catalog.jsonl
```

MySQL 기동과 `.env`의 `DATABASE_URL` 설정을 마친 뒤 실행합니다.

`pnpm db:check:local`로 설정 주소와 실행 중인 `yakgwa-mysql`의 포트를 비교할 수 있습니다. Prisma는 대상 DB 이름을 표시하고 실행 중인 포트로 마이그레이션 상태를 조회합니다. 포트가 다르거나 마이그레이션이 대기 중이면 종료 코드 1을 반환합니다.

```bash
pnpm --filter @yakgwa/be db:migrate
python3 data-pipeline/korea_catalog.py load
```

`load`는 제품명, 업체명, 허가 상태, 전문·일반 구분과 성분 원문을 `CatalogEntry`에 저장합니다. `CatalogImport`에는 입력 CSV 폴더 위치와 `export`로 재현할 수 있는 JSONL의 SHA-256을 기록합니다. 같은 변환본을 다시 적재하면 기존 `CatalogImport`를 재사용합니다. 서비스 검색·판정에 품목을 노출하려면 검토한 성분과 함량을 활성 `PolicyRelease`에 연결해야 합니다. [ADR-0006 Git 정책 원본과 PolicyRelease 적재](docs/adr/0006-git-policy-source-and-release-loading.md)

카탈로그를 적재한 뒤 `data/policies/`의 정책 원본을 정책 버전으로 적재하고 활성화합니다. 작업 트리가 아니라 지정한 커밋(기본 `HEAD`)의 파일을 읽으므로, 정책 원본을 바꿨다면 먼저 커밋합니다. 파일 형식은 [`data/policies/README.md`](data/policies/README.md)에 있습니다.

```bash
pnpm --filter @yakgwa/be db:load:policies --environment demo --commit HEAD
```

명령이 출력한 `SERVICE_ENVIRONMENT`와 `POLICY_COMMIT_SHA`를 `.env`에 넣고 BE를 시작합니다. 검토 품목이 카탈로그 원본과 대조되지 않거나 형식이 틀리면 적재 전체가 실패하고 기존 활성 버전이 유지됩니다. 실제 품목 없이 화면만 확인할 때는 먼저 `pnpm --filter @yakgwa/be build`로 `dist/`를 빌드한 뒤 `pnpm --filter @yakgwa/be db:seed:demo`로 같은 적재 경로에 가상 품목과 가상 정책을 넣습니다.

운영자 화면(`/maintenance`)의 출처 점검을 확인할 때는 정책 버전을 적재한 뒤 `pnpm --filter @yakgwa/be db:seed:demo-runs`로 가상 유지보수 실행 4건(데이터 수정 가능, 변경 없음, 엔진에 없는 조건, 코드 수정안)을 넣습니다. 이미 있는 실행은 건드리지 않아 여러 번 실행해도 같고, 실제 규정 개정이 아닙니다.

| 구분           | 대상 경로 / 자원                                                                                                                                       | AI 권한                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| 패치 제안 허용 | `data/policies/` (실제 BE 대상은 DATA 수정안만 생성; `be/src/policies/`, `be/tests/policies/` 정책 코드·테스트 수정안은 시연용 `ai/demo-target/` 전용) | 수정안 생성 가능 (격리 검증 샌드박스에서 검증) |
| 접근·수정 차단 | `be/tests/evaluation/`                                                                                                                                 | 읽기·수정 모두 차단 (독립 평가 무결성 유지)    |
| 운영·보안 경계 | `be/src/api/routes/` (유지보수 라우트, 승인·반려 게이트는 예정), `ai/runner/`, `ai/core/runner.py`, `ai/core/target.py`, `infra/`, 운영 MySQL          | 직접 쓰기 및 무승인 배포 금지                  |

## 실험 및 평가 개요

외부 규정 변화 시나리오(`ai/patcher/scenarios/`: S1, S2, S3, S3b, S4, S6, S7 — S5는 단위 테스트; 신규 의약품 추가, 허용 기준 변경, 새로운 판단 조건 등장, 입력 부족, 정보 부족, 테스트 실패 후 재시도, 공식 자료 충돌, 의미 없는 문서 변경)를 대상으로 아래 방식을 동일 조건에서 비교·평가합니다.

- **Baseline A:** 규칙 기반 자동화
- **Baseline B:** 단일 LLM 호출(추가 탐색·재시도 없음)
- **Proposed:** Agentic AI 유지보수 하네스(추가 탐색·도구 선택·격리 테스트 피드백 재시도)
- **Human Reference:** 수동 유지보수 작업 시간 및 검토 부담 측정

## 기술 스택

| 영역                   | 기술                                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| Frontend (`fe/`)       | React, TypeScript, Vite (`pnpm`)                                                               |
| Backend (`be/`)        | Node.js, TypeScript, Express, Zod, Prisma, Vitest (`pnpm`)                                     |
| AI Harness (`ai/`)     | Python, FastAPI, `jsonschema`, `pdfplumber`, LLM Tool Calling, `httpx`, `BeautifulSoup` (`uv`) |
| Database & Policy SSOT | MySQL 8.4 + Git 추적 정책 JSON(`data/policies/`)                                               |
| Infra (`infra/`)       | Docker Compose, Nginx Reverse Proxy, AWS EC2 단일 호스트                                       |

## 저장소 구조

```text
yakgwa/
├── fe/                         # React + TypeScript 프런트엔드 (사용자 판단 UI + 관리자 HITL 검토 UI)
├── be/                         # Node.js + TypeScript + Express + Prisma + Vitest 백엔드
│   ├── src/
│   │   ├── config/             # BE 환경변수 검증
│   │   ├── loaders/            # 서버 의존성 조립 · 정책 적재 · 계약 생성
│   │   ├── clients/            # 하네스 HTTP 연결
│   │   ├── app.ts              # Express 앱 생성 및 라우터 등록
│   │   ├── api/                # HTTP 라우트와 컨트롤러 (유지보수 알림·읽기 전용 조회 포함, 승인 게이트 예정)
│   │   ├── dto/                # HTTP 입출력 Zod 스키마 · OpenAPI 및 공유 계약 원본
│   │   ├── entity/             # 도메인 엔티티 · 표준 판단 입력 · 공통 값 타입
│   │   ├── middlewares/        # 내부 요청 인증
│   │   ├── services/           # 의약품 판단 · 유지보수 실행 · 정책 버전 반영 유스케이스
│   │   ├── repositories/       # Prisma 기반 MySQL 접근 계층
│   │   └── policies/           # 순수 결정론적 판단 엔진 · 규칙 handler · Input Registry
│   └── tests/
│       ├── *.test.ts           # API · 정책 · 판정 단위 및 MySQL 통합 테스트
│       └── evaluation/         # [AI 접근 차단] 독립 정답 평가 테스트
├── ai/                         # Python + FastAPI (Agentic 유지보수 하네스 전담)
│   ├── api/                    # 유지보수 실행 API(FastAPI) · 실행 프로세스 관리
│   ├── checker/                # 공식 문서 수집 · 스냅샷 · 비교 · 점검 결과 생성
│   ├── core/                   # 공유 계약 검증 · Delta v2 승인 판정·적용 · 샌드박스 러너
│   ├── demo-target/            # 시연·평가 전용 판단 엔진 및 정책 데이터
│   ├── evaluation/             # 변경 점검기 정확도 평가 데이터와 실행기
│   ├── llm/                    # 공용 LLM 클라이언트 · 키 풀 스케줄러 · 비용·프롬프트 로더
│   ├── patcher/                # 패치 하네스 · 시험 시나리오(`scenarios/`: S1, S2, S3, S3b, S4, S6, S7)
│   ├── prompts/                # 분류 · 코드 생성 · 연구 에이전트 시스템 프롬프트
│   ├── researcher/             # 공식 근거 탐색 연구 에이전트
│   ├── runner/                 # 격리 검증 샌드박스 컨테이너 이미지와 검증 스크립트 (ADR-0007)
│   └── tests/                  # AI 하네스 · 점검기 · API 테스트 (S5 재시도 단위 테스트 포함)
├── contracts/                  # FE·BE·AI 공유 계약 JSON Schema · capability 목록 · 출처 목록 · 예시
├── data/
│   └── policies/               # [AI 패치 허용] Git 추적 선언적 정책 JSON 원본 (승인 시 MySQL 동기화)
├── data-pipeline/              # 의약품 참고 CSV 검증 및 변환
├── datasets/
│   └── medication-reference/   # 의약품 참고 데이터 (승인된 정책 원본 아님)
├── reference/                  # 국가별 규제 영역 · 기관 · 규제 용어집 참조 데이터
├── reports/                    # 변경 보고서, 실행 Trace 및 Baseline 비교 평가 기록
├── scripts/                    # Git 설정, 시크릿·ADR 검사, 계약 병합, 앱 실행·worktree 관리 스크립트
├── infra/                      # Docker Compose (로컬 MySQL / 배포 구성) 및 Nginx 설정
├── docs/                       # 서비스 문서, 에이전트 작업 규칙 및 ADR
└── GLOSSARY.md                 # 단일 컨텍스트 도메인 용어집
```

## 빠른 시작

### 사전 요구사항

- Node.js 22.12+ (22.x) 및 `pnpm`
- Python 3.13+ 및 `uv`
- Docker 및 Docker Compose

### 1. 설치 및 환경변수 설정

```bash
pnpm install
pnpm setup:git
cp .env.example .env
```

`pnpm setup:git`은 팀 표준 Git 설정과 함께 계약 생성물 merge driver(`yakgwa-contracts`)를 설정하고, `pnpm check:git`이 설정됐는지 확인합니다. `.gitattributes`가 계약 생성물(`contracts/<묶음>/*.schema.json`, `contracts/source/catalog.json`, `contracts/capabilities/*.json`, `fe/src/contracts/*.generated.ts`)에 이 driver를 붙입니다. 병합 중 생성물이 충돌하면 driver는 우리 쪽 내용을 둔 채 충돌로 남기지 않고, 병합 커밋 직전에 Git 훅(`pre-merge-commit`·`post-merge`, 다른 파일 충돌을 풀고 마치는 커밋은 `pre-commit`)이 `pnpm run contracts:generate`로 다시 만들어 그 병합 커밋에 담습니다(`scripts/merge-contracts.mjs`). 생성에 실패하면 병합 커밋을 만들지 않으니 원본 충돌을 고친 뒤 `git commit`으로 마칩니다. rebase에서는 훅이 돌지 않으므로 rebase 뒤 첫 커밋이 다시 생성하고, 그 전에 push하면 `pre-push`의 `contracts:check`가 막습니다.

`pnpm install`은 BE `postinstall`에서 서비스 DB와 디버깅 DB의 Prisma 클라이언트를 생성합니다. DB 연결은 필요하지 않습니다. 설치 뒤 Prisma 스키마를 바꿨다면 `pnpm --filter @yakgwa/be db:generate`로 다시 생성합니다.

### 2. 로컬 MySQL 실행 및 마이그레이션

```bash
docker compose -f infra/docker-compose.yml --env-file .env up -d --wait mysql mysql-debug
pnpm --filter @yakgwa/be db:migrate
pnpm --filter @yakgwa/be db:migrate:debug
```

`db:migrate:debug`는 판정 실행 단계를 남기는 별도 디버깅 DB(`DEBUG_DATABASE_URL`)에 마이그레이션을 적용합니다. 기존 `.env`를 사용 중이면 `.env.example`의 디버깅 DB 설정을 추가합니다.

### 3. 백엔드 실행 및 확인

```bash
pnpm --filter @yakgwa/be dev
curl -i http://127.0.0.1:3000/health
```

- **Swagger UI:** [localhost:3000/api-docs](http://localhost:3000/api-docs)
- **OpenAPI JSON:** [localhost:3000/openapi.json](http://localhost:3000/openapi.json)
- **AI 하네스 실행 및 검증:** [ai/README.md](ai/README.md) 참고

### 주요 검증 명령어

```bash
pnpm --filter @yakgwa/be typecheck
pnpm --filter @yakgwa/be lint
pnpm --filter @yakgwa/be test
pnpm run format:check
```

실제 MySQL 통합 테스트는 마이그레이션을 적용한 테스트용 DB 주소를 `TEST_DATABASE_URL`과 `TEST_DEBUG_DATABASE_URL`에 설정해 실행합니다. 설정하지 않으면 해당 테스트는 건너뜁니다.

### Git hook

`pnpm install` 시 husky가 아래 훅을 설치합니다.

- **`pre-commit`:** 병합 중 충돌한 계약 생성물이 있으면 `node scripts/merge-contracts.mjs --regenerate`로 다시 생성해 스테이징한 뒤, 시크릿 스캔과 `lint-staged`(`lint-staged.config.mjs`)로 스테이징된 파일만 검사합니다. 위반이 있으면 커밋을 막습니다.
  - 모든 파일: Prettier
  - `ai/**/*.py`: Ruff
  - `fe/**/*.{ts,tsx,js,jsx}`: FE 설정(`fe/.oxlintrc.json`)의 `oxlint`(경고도 위반으로 봄)
  - `be/**/*.{ts,js,mjs}`: BE flat config(`be/eslint.config.mjs`)의 ESLint
  - `be/prisma/**/*.prisma`: 본 스키마와 디버깅 스키마의 `prisma validate`(DB 연결 불필요)
  - `docs/adr/**`: `pnpm run check:adr`(ADR 번호 중복 검사)
  - 실패 재현: `pnpm run check:secrets`, `pnpm --filter @yakgwa/fe exec oxlint --deny-warnings`, `pnpm --filter @yakgwa/be lint`, `pnpm --filter @yakgwa/be db:validate`, `pnpm run check:adr`
- **`commit-msg`:** commitlint로 Conventional Commits 형식을 검사합니다.
  - 브랜치 이름의 이슈 번호(예: `fix/125-…`의 `125`)와 다른 이슈를 닫는 커밋(`Closes #N`, `Fixes #N` 등)을 거부합니다(`scripts/check-closing-issue.mjs`, #163).
- **`pre-merge-commit` · `post-merge`:** 병합 커밋 직전·직후에 `node scripts/merge-contracts.mjs --regenerate`를 실행해 충돌로 보류된 공유 계약 생성물을 최신 원본 기준으로 다시 생성합니다.
- **`pre-push`:** `pnpm run check:push`를 실행하고, 실패하면 push를 막습니다. Prisma 클라이언트를 생성한 뒤 FE·BE `typecheck`, 공유 계약 생성물 일치 검사(`pnpm run contracts:check`), DB 없이 도는 BE 정책·판정 단위 테스트(`pnpm run test:policy`)를 돌립니다. `be/tests`에서 이름이 `-mysql.test.ts`로 끝나는 MySQL 테스트와 독립 정답 평가 테스트만 빼고 모두 고르므로, MySQL이 필요한 테스트는 반드시 이 이름 규칙을 따릅니다. MySQL 없이 몇 초 안에 끝나며, MySQL 통합 테스트와 AI 전체 테스트는 CI가 맡습니다.
  - 실패 재현: `pnpm run check:push`, 또는 단계별로 `pnpm --filter @yakgwa/fe typecheck`, `pnpm --filter @yakgwa/be typecheck`, `pnpm run contracts:check`, `pnpm run test:policy`

## 법적 면책 고지

> **Disclaimer:** 본 서비스가 제공하는 판정 결과는 각국 공식 기관 자료를 기반으로 정리한 **사전 확인용 참고 정보**이며, 법적·의학적 자문이나 공식 통관 허가를 보장하지 않습니다. 세관 신고 대행 및 개인별 처방 판단은 지원하지 않으며, 최종 반출입 가능 여부는 출국 전 방문국 세관·보건당국·대사관에 직접 확인해야 합니다.

## 문서 및 참고 자료

- **서비스 문서 (기획·설계·조사):** [docs/README.md](docs/README.md)
- **AI 유지보수 하네스 상세:** [ai/README.md](ai/README.md)
- **도메인 용어집:** [GLOSSARY.md](GLOSSARY.md)
- **아키텍처 결정 기록(ADR):** `docs/adr/`
- **이슈 및 Spec 관리:** [GitHub Issues](https://github.com/WooDDANG/yakgwa/issues)

## 팀 구성

| 역할             | 이름     | GitHub                                                   |
| ---------------- | -------- | -------------------------------------------------------- |
| 기획             | 이가휘   | [@yikahilll](https://github.com/yikahilll)               |
| AI               | 마시후라 | [@aruhhsaM](https://github.com/aruhhsaM)                 |
| BE               | 강현우   | [@WooDDANG](https://github.com/WooDDANG)                 |
| FE               | 김미현   | [@mihyeonKim](https://github.com/mihyeonKim)             |
| 디자인·기획 보조 | 임세영   | [@sally3831777-ops](https://github.com/sally3831777-ops) |
