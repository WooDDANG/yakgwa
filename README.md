# Yakgwa (약과)

> _"해외 갈 때 약 챙기는 일? 약과지!"_

**Yakgwa**는 해외 출국 시 소지 의약품의 국가별 반출입 규정을 사전에 확인할 수 있는 참고 서비스이자, 외부 의약품 정보·법령 변화에 대응하는 **Agentic AI 기반 규제 유지보수 시스템**입니다.

## 왜 이렇게 설계했는가

해외 의약품 반입은 자주 겪지 않지만 한 번 잘못 판단하면 압수·벌금·입국 거부·형사 입건으로 이어지는 **저빈도·고위험(Low-Frequency, High-Risk)** 행동입니다. 규정은 국가·성분·함량·투약 일수·제형에 따라 달라지고 수시로 개정됩니다. 매 요청마다 LLM에 직접 질의하면 할루시네이션과 일관성 부족 문제가 생기고, 반대로 모든 규정 변경을 사람이 수작업으로 추적하면 유지보수 비용이 급격히 커집니다.

Yakgwa는 **사용자 요청 처리**와 **외부 규정 유지보수**의 책임을 완전히 분리해 이 문제를 해결합니다.

- **사용자 요청 ➔ 결정론적 판단 엔진 (`be/`):** 사용자 검색·조건 입력에 대해 LLM을 호출하지 않고, 승인된 정책 데이터(`제품 ➔ WHO INN 성분 ➔ 성분 분류 ➔ 국가별 규정`)와 순수 함수 기반 규칙 엔진(`be/src/policies/`, 8종 규칙 handler)으로 일관된 판정 결과, 필요 절차, 원문 인용 근거를 반환합니다.
- **규정 변경 대응 ➔ Agentic AI 유지보수 하네스 (`ai/` + `be/`):** 공식 기관 웹·PDF 원문을 스냅샷으로 수집·비교해 변경 구간만 LLM으로 분류하고, 백엔드의 규칙 구성(`contracts/capabilities/rule-types.json`)과 일본 판정 설계·검수 기록(`data/policies/jp-reference/`)을 기준으로 변경을 **`DATA` / `CODE` / `HUMAN`** 갈래로 자동 분류합니다. 데이터 수정안은 일회용 Docker 샌드박스(`RepoRunner`)에서 정책 적재·BE 정책 시험·격리 판정 비교·독립 정답 관문까지 검증한 뒤 변경 보고서와 출처 점검 내역을 제출하며, 최종 승인·반영은 사람이 맡습니다.

## 시스템 아키텍처

```mermaid
flowchart TD
    U[여행자 / 관리자] --> N[Nginx Reverse Proxy]
    N --> FE[Frontend · React + TS + Vite]
    N --> BE[Backend API · Express + TS + Zod]
    BE --> APP[애플리케이션 · be/src/services/]
    APP --> E[결정론적 판단 엔진 · be/src/policies/ · classify → verdict → combine]
    APP --> REPO[데이터 접근 · Prisma]
    REPO --> DB[(MySQL · 57개 테이블 · 정책/이력/세션/참조데이터/유지보수)]
    S[공식 기관 출처 · 일본 MHLW · NCD 웹 4 + PDF 2] --> AI[AI Maintenance Harness · Python/FastAPI]
    APP <-->|내부 HTTP · x-internal-token · 상태 알림/산출물 동기화| AI
    AI -->|표준 로직 유형 분류 · DATA/CODE/HUMAN| PLAN[로직 계획 · Delta v2 · 연구 에이전트]
    PLAN -->|수정안 검증| W[격리 검증 샌드박스 · 일회용 Docker · yakgwa-repo-runner]
    W -->|포맷 · tsc · parsePolicyFiles · test:policy · RepoSimulator · 독립 정답| AI
    AI -->|출처 점검 내역 · 변경 보고서 · 수정안| APP
    APP -->|웹 검토 · 승인 후 별도 반영 작업| P[GitHub PR · CI · 머지 · db:load:policies · 복구]
    P --> DB
```

## 주요 기능 및 판정 체계

### 1. 여행자용 반출입 사전 확인 (`/` · `/history` · `/guide`)

- **한국 출발 ➔ 일본 입국 확정 규칙 엔진 구축:** 일본 후생노동성(MHLW)·마약단속부(NCD) 법령·고시 기반 확정 규칙 38건을 반영한 규정 파일 **44개**, 성분군 **7개**, 일본 규제 물질 참조 데이터 **1,207종**(38개 테이블 JSON), 공식 출처 레코드 **30개**를 Git 정책 정본(`data/policies/`)으로 관리합니다.
- **식약처 카탈로그 전수 대조 및 성분 연결:** 식약처 허가 품목 **42,677개**(정상 35,173개) 파생값 적재(`db:import:mfds`, ADR-0014)와 원료코드(M코드) ➔ 일본 규제 목록 물질 연결표(ADR-0015)를 지원합니다.
- **3단계 결정론적 평가 (`classify → verdict → combine`):**
  - 8종 규칙 handler(`prohibited`, `approval_required`, `no_restriction_found`, `requires_review`, `quantity_limit`, `concentration_limit`, `days_supply_limit`, `count_limit`)로 성분 분류, 성분 총량 합산, 유리 염기/표시 염 함유 비율 계산, 외용제 개수(24개) 기준, 며칠분(30일/60일) 기준을 처리합니다.
  - 규칙이 요구하는 입력만 동적으로 묻는 **추가 질문**(Input Registry 기반 4종: `quantity`·`boolean`·`enum`·`date` + `모름`, ADR-0008)과 정책 버전을 고정하는 **판정 세션**(`sessionId`, 409 자동 재판정, ADR-0010)을 제공합니다.
- **판정 상태와 독립적인 필요 절차 & 원문 인용 근거:**
  - 품목별로 확인된 **필요 절차 4종**(수입확인증 신청, 마약 휴대 수입허가 신청, 각성제 원료 휴대 수입허가 신청, 의사 증빙 휴대, ADR-0013)을 긴급도 순으로 반환합니다.
  - 모든 근거에 출처 URL, 원문 위치, 원문 인용(`quote`)·법령 등급(`grade`)·한국어 번역·스냅샷 대조 검증 결과(#450), 규제 영역별 **coverage** 및 판정 한계, 면책 고지를 함께 제공합니다.

### 2. 4단계 판정 상태 체계

| 내부 상태 코드         | UI 신호등 매핑              | 의미                                                      |
| ---------------------- | --------------------------- | --------------------------------------------------------- |
| `NO_RESTRICTION_FOUND` | 🟢 확인 범위 내 제한 미발견 | 확인된 공식 기준 내 별도 제한 없음(무조건 통과 보장 아님) |
| `APPROVAL_REQUIRED`    | 🟡 사전 승인·서류 필요      | 영문 처방전·의사 소견서 또는 사전 반입 허가 필요          |
| `PROHIBITED`           | 🔴 반입 금지                | 해당 국가 법령상 반입 불가 성분·조건 해당                 |
| `UNKNOWN`              | 🟡/⚪ 판단 보류 (확인 필요) | 정보 부족·해석 필요·출처 충돌로 자동 확정 불가            |

### 3. AI 규정 유지보수 및 출처 점검 시연 화면 (`/maintenance` · `/maintenance/:runId`)

- **공식 출처 자동 점검 및 변경 구간 시각화:** 일본 공식 출처 6개(웹 4 + PDF 2)의 이전·현재 원문 스냅샷을 비교해 출처별 버전 변화(`v1 → v2`), 단어 단위 diff, 한국어 번역, AI 분류 이유, 반영 방식 배지(`데이터 수정` / `코드 수정 필요`)를 하단 **점검**(`/maintenance`) 메뉴에서 실시간 폴링으로 확인할 수 있습니다.
- **표준 로직 유형 기반 갈래 분류(`ai/patcher/logic_plan.py`):** 백엔드의 capability 목록(`contracts/capabilities/rule-types.json`)과 일본 설계 기록(`data/policies/jp-reference/`, 표준 로직 유형 14개·결정 D1~D29)을 대조해 변경을 `DATA` / `CODE` / `HUMAN`으로 분류합니다.
  - **`DATA`:** 기존 규칙의 값·성분군 변경은 Canonical Regulation Delta v2로 DATA 수정안을 생성하고 Docker 샌드박스 검증 및 승인 가능 수정안 PR 본문(`pr-body.md`)까지 자동 작성합니다.
  - **`CODE`:** 엔진에 없는 규칙 유형(`NOT_IN_ENGINE`)이나 새 처리기·분류 단계가 필요한 변경은 억지 데이터 패치를 막고 코드 수정 필요로 사람 확인(`ESCALATED`)에 넘깁니다.
  - **`HUMAN`:** 해석에 기댄 결정(`is_interpretation=1`)에 묶인 규칙, 인용 검증 실패 근거, 정보 부족·출처 충돌은 연구 에이전트에도 맡기지 않고 무조건 사람 확인으로 차단합니다.
- **보관본 재생 시연(`replay_case`) 및 재검증(`revalidation`):** `YAKGWA_ALLOW_REPLAY=1` 환경에서 과거 공식 문서 보관본 쌍을 안전하게 재생해 전체 유지보수 흐름을 시연할 수 있으며, 승인 전 기준 커밋이 바뀌면 모델 호출 없이 diff를 새 기준 커밋에 재검증합니다.

## AI 안전성 및 수정 권한 경계

AI가 운영 DB나 평가 테스트를 임의로 훼손하지 못하도록 수정 가능 경로와 차단 경로를 엄격히 분리합니다. 상세 설계는 [ADR-0004](docs/adr/0004-layered-backend-architecture.md), [ADR-0005](docs/adr/0005-web-policy-release-and-recovery.md), [ADR-0007](docs/adr/0007-container-sandbox-and-answer-key-gate.md)에 정의합니다.

| 구분           | 대상 경로 / 자원                                                                                                        | AI 권한                                                                                |
| -------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 패치 제안 허용 | `data/policies/` (`regulations/`, `ingredient-groups/` DATA 수정안; 작업 트리는 직접 쓰지 않고 기준 커밋 사본에서 생성) | 수정안 생성 가능 (격리 Docker 샌드박스 `RepoRunner` 및 실제 BE 독립 정답 검증)         |
| 접근·수정 차단 | `be/tests/evaluation/` (독립 정답 평가 테스트), `.env`                                                                  | 읽기·수정 모두 차단 (독립 평가 무결성 유지)                                            |
| 운영·보안 경계 | `be/src/policies/`, `be/src/api/routes/`, `ai/core/runner.py`, `ai/core/target.py`, `infra/`, 운영 MySQL                | 직접 쓰기 및 무승인 배포 금지 (엔진 변경 필요 시 `CODE` 경로로 사람 확인 에스컬레이션) |

> 과거 시연용 데모 판단 엔진(`ai/demo-target/`)과 코드 패치 시나리오 CLI는 실제 BE 대상 통합 완료 후 저장소에서 은퇴했으며, 기존 실험 재현은 `legacy-demo-before-415` 태그에서 수행합니다.

## 검증 및 평가 결과 요약

| 검증 영역                           | 대상 및 방법                                                                                          | 주요 결과                                                                                                                                                              | 상세 문서                                                                            |
| :---------------------------------- | :---------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------- |
| **변경 탐지·잡음 제거 정확도**      | 일본 공식 출처 실제 Wayback 보관본 11쌍 (바뀐 구간 49곳: 규정 변경 8, 잡음 31, 모호 10)               | 규정 변경 재현율 **8/8 (100%)**, 위험한 누락 **0건**, 잡음 제거 **31/31 (100%, NVIDIA Nemotron)**, 사람 검토 대상 구간 **100% ➔ 24.5%**로 절감                         | [ai/evaluation/README.md](ai/evaluation/README.md)                                   |
| **패치 하네스 안전성·반복 안정성**  | 시나리오 7종 × 5회 반복 평가 (`legacy-demo-before-415`, 캐시 미사용, 35회 실행)                       | 시나리오 성공 **34/35 (97.1%)**, 적절한 보류 **14/15**, 과잉 보류 **0**, 불필요한 코드 수정 **0**, 의미 오류(필드 치환) 1건을 **독립 정답 관문이 자동 차단(`FAILED`)** | [ai/patcher/README.md](ai/patcher/README.md)                                         |
| **일본 확정 규칙 대규모 영향 검증** | 식약처 카탈로그 정상 품목 **35,173개**(전체 42,677개) × 3개 시나리오(7·45·90일분) 교체 전후 판정 대조 | 지정약물·한도표 외 향정 금지 **+22품목** 식별, 마약·각성제 원료 허가 및 의사 증명서 절차 정밀 분리, 유리 염기 환산·외용제 24개 기준·해석 연결 보류 검증 완료           | [docs/japan-curated-rules-before-after.md](docs/japan-curated-rules-before-after.md) |
| **계약·레이어·자동 회귀 테스트**    | BE Zod ➔ JSON Schema ➔ FE 타입 8종 계약 생성물 CI 검사 + 단위/통합 테스트                             | FE **143개**, AI **902개** 자동 테스트 및 BE 정책·계약·레이어 lint·MySQL 통합·독립 정답 평가 관문 구축                                                                 | [contracts/README.md](contracts/README.md)                                           |

## 데이터 적재 및 정책 버전 관리

[`datasets/medication-reference/`](datasets/medication-reference/)는 정리된 의약품 참고자료이며, 서비스 판단에 사용하는 승인된 정책 원본이 아닙니다.

[`data-pipeline/`](data-pipeline/)에서 국내 참고 CSV의 품목·성분 연결을 검사하고, 카탈로그를 MySQL에 적재할 수 있습니다.

```bash
# 1) 기본 국내 참고 CSV 검사 및 적재
python3 data-pipeline/korea_catalog.py check
python3 data-pipeline/korea_catalog.py export > /tmp/yakgwa-korea-catalog.jsonl
pnpm --filter @yakgwa/be db:migrate
python3 data-pipeline/korea_catalog.py load

# 2) 식약처 정규화 CSV 4종 파생값 적재 (ADR-0014, 약 42,677 품목)
pnpm --filter @yakgwa/be db:import:mfds <정규화 CSV 폴더>
```

MySQL 기동과 `.env`의 `DATABASE_URL` 설정을 마친 뒤 실행합니다. `pnpm db:check:local`로 설정 주소와 실행 중인 `yakgwa-mysql`의 포트 및 마이그레이션 상태를 확인할 수 있습니다.

카탈로그를 적재한 뒤 `data/policies/`의 정책 원본을 정책 버전(`PolicyRelease`)으로 적재합니다. 작업 트리가 아니라 지정한 커밋(기본 `HEAD`)의 파일을 읽으므로, 정책 원본을 바꿨다면 먼저 커밋합니다([ADR-0006](docs/adr/0006-git-policy-source-and-release-loading.md), 파일 형식: [`data/policies/README.md`](data/policies/README.md)).

```bash
pnpm --filter @yakgwa/be db:load:policies --environment demo --commit HEAD
```

- BE의 검색·판정은 정책 버전이 아니라 현재 정책(`current_*` 테이블, [ADR-0018](docs/adr/0018-mysql-current-policy-ssot.md))을 읽습니다. 현재 정책이 비어 있으면 `db:load:policies --environment`와 `db:seed:demo`가 방금 적재한 정책 버전으로 채우고, 이미 있으면 바꾸지 않습니다. 개발 DB의 현재 정책을 다시 채우는 방법은 [이행 절차](docs/architecture/current-policy-migration.md#개발-db-다시-채우기)를 따릅니다.
- 실제 품목 없이 화면만 확인할 때는 `pnpm --filter @yakgwa/be build` 뒤 `pnpm --filter @yakgwa/be db:seed:demo`로 가상 품목과 가상 정책을 적재할 수 있습니다.
- 시연용 출처 점검·유지보수 화면(`/maintenance`)을 바로 확인할 때는 정책 버전 적재 후 `pnpm --filter @yakgwa/be db:seed:demo-runs`로 가상 유지보수 실행 4건(데이터 수정 가능, 변경 없음, 엔진에 없는 조건, 코드 수정안)을 적재할 수 있습니다.

## 기술 스택

| 영역                   | 기술                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| Frontend (`fe/`)       | React, TypeScript, Vite, Tailwind CSS, Vitest, React Testing Library (`pnpm`)                       |
| Backend (`be/`)        | Node.js 22, TypeScript, Express 5, Zod 4, Prisma 7, Vitest (`pnpm`)                                 |
| AI Harness (`ai/`)     | Python 3.13, FastAPI, `jsonschema`, `pdfplumber`, LLM Tool Calling, `httpx`, `BeautifulSoup` (`uv`) |
| Database & Policy SSOT | MySQL 8.4 (57개 테이블) + Git 추적 정책 JSON(`data/policies/`)                                      |
| Infra (`infra/`)       | Docker Compose, Nginx Reverse Proxy, 격리 검증 컨테이너(`yakgwa-repo-runner`)                       |

## 저장소 구조

```text
yakgwa/
├── fe/                         # React + TS 프런트엔드 (여행자 판정 UI + 조회 기록 + 유지보수·출처 점검 시연 UI)
├── be/                         # Node.js + TS + Express + Prisma + Vitest 백엔드
│   ├── prisma/                 # 단일 MySQL 스키마(57개 테이블: 핵심 18 + 일본 참조 16 + 설계·검수 23) 및 마이그레이션
│   ├── src/
│   │   ├── config/             # BE 환경변수 검증 · 로거
│   │   ├── loaders/            # 앱 조립 · 카탈로그/정책 적재 · 격리 판정 · 일본 정책 전후 비교 · 계약 생성
│   │   ├── clients/            # AI 유지보수 하네스 HTTP 클라이언트
│   │   ├── app.ts              # Express 앱 생성 및 라우터 등록
│   │   ├── api/                # HTTP 라우트 · OpenAPI 생성 · 실패 결과 표 (읽기 전용 유지보수·내부 알림 포함)
│   │   ├── dto/                # HTTP 입출력 Zod 스키마 · OpenAPI 및 공유 계약 원본 (ADR-0009)
│   │   ├── entity/             # 도메인 엔티티 · 표준 판단 입력 · 원문 인용 · 일본 참조/설계 타입
│   │   ├── middlewares/        # 내부 토큰 인증 · 요청 로깅 · no-store · 오류 응답
│   │   ├── services/           # 의약품 판정 · 판정 세션 · 조회 기록 · 유지보수 실행 동기화·조회 유스케이스
│   │   ├── repositories/       # Prisma 기반 MySQL 접근 계층
│   │   └── policies/           # 순수 결정론적 판단 엔진 · 성분 분류(classify) · 8종 규칙 handler · Input Registry
│   └── tests/
│       ├── *.test.ts           # API · 정책 · 계약 · 레이어 lint · 판정 단위 및 MySQL 통합 테스트
│       └── evaluation/         # [AI 접근 차단] 독립 정답 평가 테스트 (실제 BE 정답 포함)
├── ai/                         # Python + FastAPI (Agentic 유지보수 하네스 전담, 실제 BE 대상)
│   ├── api/                    # 유지보수 실행 API(FastAPI) · 프로세스 관리 · BE 내부 알림 · 스냅샷/출처 점검 조회
│   ├── checker/                # 공식 출처 수집 · 스냅샷 · diff/표 비교 · LLM 분류 · 출처 점검 내역(source_checks)
│   ├── core/                   # 공유 계약 검증 · Delta v2 승인 판정·적용 · 재검증 diff 적용 · Docker 샌드박스 러너
│   ├── evaluation/             # 변경 점검기 정확도 평가 데이터(보관본 11쌍)와 실행기·결과
│   ├── llm/                    # 공용 LLM 클라이언트 · NVIDIA 키 풀 스케줄러 · 비용 한도 · 프롬프트 로더
│   ├── patcher/                # 실제 BE 하네스 · 표준 로직 유형 갈래(logic_plan) · PR 본문 · 격리 판정 · 독립 정답 관문
│   ├── prompts/                # 분류 · 코드 생성 · 연구 에이전트 시스템 프롬프트
│   ├── researcher/             # 공식 근거 탐색 연구 에이전트 및 읽기 전용 도구 9종
│   ├── runner/                 # 실제 저장소 격리 검증 샌드박스 컨테이너(`yakgwa-repo-runner`, ADR-0007)
│   └── tests/                  # AI 하네스 · 점검기 · 로직 계획 · 출처 점검 · API 자동 테스트 (902개)
├── contracts/                  # BE Zod 생성 계약(판정·Delta v2·capability·출처 목록) + 유지보수 스키마·예시
├── data/
│   └── policies/               # [AI DATA 패치 허용] Git 정책 정본 (규정 44 · 출처 30 · 품목 7 · 성분군 7 · 일본 참조/설계 38)
├── data-pipeline/              # 식약처 카탈로그 검증·적재 및 일본 참조/설계 JSON 내보내기(`jp_rules/`)
├── datasets/
│   └── medication-reference/   # 의약품 참고 데이터 (승인된 정책 원본 아님)
├── reference/                  # 국가별 규제 영역 · 기관 · 규제 용어집 · 성분명 참조 데이터
├── reports/                    # 유지보수 실행 기록 · 변경 보고서 · 수정안 출력 (Git 제외)
├── scripts/                    # Git 설정, 시크릿·ADR 검사, 계약 병합, 성분 연결표 추출, 앱 실행·worktree 관리
├── infra/                      # Docker Compose (로컬 MySQL / 배포 구성) 및 Nginx 설정
├── docs/                       # 서비스 문서, 아키텍처, API 명세, ERD, 평가 보고서, ADR(0001~0017)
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

`pnpm setup:git`은 팀 표준 Git 설정과 함께 계약 생성물 merge driver(`yakgwa-contracts`) 및 husky 훅 폴더(`.husky/_`)를 설정하며, `pnpm check:git`으로 상태를 확인합니다. `.gitattributes`가 계약 생성물(`contracts/<묶음>/*.schema.json`, `contracts/source/catalog.json`, `contracts/capabilities/*.json`, `fe/src/contracts/*.generated.ts`)에 이 driver를 붙입니다. 병합 중 생성물이 충돌하면 병합 커밋 직전·직후 Git 훅이 `pnpm run contracts:generate`로 다시 생성합니다(`scripts/merge-contracts.mjs`).

`pnpm install`은 BE `postinstall`에서 Prisma 클라이언트를 생성합니다. 설치 뒤 Prisma 스키마를 바꿨다면 `pnpm --filter @yakgwa/be db:generate`로 다시 생성합니다.

### 2. 로컬 MySQL 실행, 마이그레이션 및 정책 적재

```bash
docker compose -f infra/docker-compose.yml --env-file .env up -d --wait mysql
pnpm --filter @yakgwa/be db:migrate
pnpm --filter @yakgwa/be build
pnpm --filter @yakgwa/be db:seed:demo
pnpm --filter @yakgwa/be db:seed:demo-runs
```

실제 카탈로그와 Git 정책 원본을 적재하려면 위 "데이터 적재 및 정책 버전 관리" 절의 `korea_catalog.py load` / `db:import:mfds` 및 `db:load:policies`를 사용합니다.

### 3. 서비스 실행 및 확인

```bash
# Backend (기본 3000)
pnpm --filter @yakgwa/be dev
curl -i http://127.0.0.1:3000/health

# Frontend (Vite 개발 서버, /api -> BE 프록시)
pnpm --filter @yakgwa/fe dev

# AI 유지보수 실행 API (내부망 전용, 기본 8000)
cd ai && uv sync --locked && uv run python -m api
```

worktree에서 BE·FE를 띄울 때는 `pnpm dev:be`, `pnpm dev:fe`, `pnpm app <대상>`을 사용합니다([docs/agents/run-app.md](docs/agents/run-app.md)).

- **Swagger UI:** [localhost:3000/api-docs](http://localhost:3000/api-docs)
- **OpenAPI JSON:** [localhost:3000/openapi.json](http://localhost:3000/openapi.json)
- **FE 상세 안내:** [fe/README.md](fe/README.md)
- **AI 하네스 실행 및 검증:** [ai/README.md](ai/README.md) · [ai/patcher/README.md](ai/patcher/README.md)

### 주요 검증 명령어

```bash
pnpm run check:push            # FE/BE typecheck + contracts:check + DB 없는 BE 정책 테스트
pnpm --filter @yakgwa/be lint
pnpm --filter @yakgwa/fe lint
pnpm --filter @yakgwa/fe test
pnpm run format:check
cd ai && uv run ruff check . && uv run ruff format --check . && uv run pytest
```

실제 MySQL 통합 테스트는 마이그레이션을 적용한 테스트용 DB 주소를 `TEST_DATABASE_URL`에 설정해 `pnpm --filter @yakgwa/be test`로 실행합니다. 설정하지 않으면 해당 테스트는 건너뜁니다.

### Git hook

`pnpm install` 및 `pnpm setup:git`으로 husky가 아래 훅을 설정합니다.

- **`pre-commit`:** 병합 중 충돌한 계약 생성물을 재생성·스테이징한 뒤 시크릿 스캔(`pnpm run check:secrets`)과 `lint-staged`로 스테이징된 파일만 검사합니다.
  - 모든 파일: Prettier
  - `ai/**/*.py`: Ruff
  - `fe/**/*.{ts,tsx,js,jsx}`: `oxlint --deny-warnings`
  - `be/**/*.{ts,js,mjs}`: ESLint (ADR-0004 레이어 import 방향 검사 포함)
  - `be/prisma/**/*.prisma`: `prisma validate`
  - `docs/adr/**`: `pnpm run check:adr`
- **`commit-msg`:** commitlint(Conventional Commits)와 브랜치 이슈 번호 일치 검사(`scripts/check-closing-issue.mjs`)를 수행합니다.
- **`pre-merge-commit` · `post-merge`:** 충돌로 보류된 공유 계약 생성물을 최신 원본 기준으로 재생성합니다.
- **`pre-push`:** `pnpm run check:push`를 실행해 Prisma 생성, FE·BE `typecheck`, `contracts:check`, `test:policy`를 통과한 경우에만 push를 허용합니다.

## 법적 면책 고지

> **Disclaimer:** 본 서비스가 제공하는 판정 결과는 각국 공식 기관 자료를 기반으로 정리한 **사전 확인용 참고 정보**이며, 법적·의학적 자문이나 공식 통관 허가를 보장하지 않습니다. 세관 신고 대행 및 개인별 처방 판단은 지원하지 않으며, 최종 반출입 가능 여부는 출국 전 방문국 세관·보건당국·대사관에 직접 확인해야 합니다.

## 문서 및 참고 자료

- **서비스 문서 인덱스:** [docs/README.md](docs/README.md)
- **전체 유저 플로우 및 FE·BE·AI 동작 구조:** [docs/architecture/system-flows-and-architecture.md](docs/architecture/system-flows-and-architecture.md)
- **AI 유지보수 시스템 설명:** [docs/explanation/약과 AI 유지보수 시스템 설명.md](docs/explanation/약과%20AI%20유지보수%20시스템%20설명.md)
- **AI 변경 점검기 · 패치 에이전트 상세:** [ai/README.md](ai/README.md) · [ai/patcher/README.md](ai/patcher/README.md)
- **일본 확정 규칙 교체 전후 비교 보고서:** [docs/japan-curated-rules-before-after.md](docs/japan-curated-rules-before-after.md)
- **도메인 용어집:** [GLOSSARY.md](GLOSSARY.md)
- **아키텍처 결정 기록(ADR 0001~0017):** `docs/adr/`
- **이슈 및 Spec 관리:** [GitHub Issues](https://github.com/WooDDANG/yakgwa/issues)

## 팀 구성

| 역할             | 이름     | GitHub                                                   |
| ---------------- | -------- | -------------------------------------------------------- |
| 기획             | 이가휘   | [@yikahilll](https://github.com/yikahilll)               |
| AI               | 마시후라 | [@aruhhsaM](https://github.com/aruhhsaM)                 |
| BE               | 강현우   | [@WooDDANG](https://github.com/WooDDANG)                 |
| FE               | 김미현   | [@mihyeonKim](https://github.com/mihyeonKim)             |
| 디자인·기획 보조 | 임세영   | [@sally3831777-ops](https://github.com/sally3831777-ops) |
