# Yakgwa (약과) 문서 인덱스

이 디렉터리는 약과(YakGwa) 프로젝트의 기획·조사·아키텍처 설계 및 에이전트 작업 규칙 문서를 관리합니다.

## 1. 아키텍처 및 유지보수 계획 (`architecture/`, `adr/`, `assets/`)

- [약과 전체 백엔드 ERD](./architecture/backend-erd.md) — 카탈로그, 정책 릴리스, 사용자 판정 이력, 디버깅, 유지보수·배포
- [약과 데모 백엔드 구현 계획서](./architecture/backend-demo-implementation-plan.md) — 일본 입국 판정 데모의 구현 순서, API 계약, 검증 기준
- [의약품 반출·반입 서비스의 Agentic AI 기반 유지보수 계획서](./architecture/의약품%20반출·반입%20서비스의%20Agentic%20AI%20기반%20유지보수%20계획서.md) — 최신 4주 MVP 범위, 결정론적 판단 엔진 + Agentic 유지보수 하네스, Sandbox Runner, 실험 설계
- [약과 글로벌 여행객 의약품 규제 시스템 구현 설계서](./architecture/global-regulatory-architecture.md) — 국제 자료 기반 공통 도메인·입력 계약, 나라별 JSON 확장, 실제 BE 대상 AI 규정 유지보수(명세 #271). 원안을 보존하고, #271 결정(계약 원본은 BE Zod, 기존 판정 API 호환 확장, `questionId`는 `<fieldId>:<medicationId>` 등)으로 바뀐 곳은 각 절에 `결정 반영(#271)`으로 표시
- **ADR (`adr/`)**
  - [0001 — 결정론적 판단 엔진과 Agentic AI 유지보수 분리](./adr/0001-deterministic-engine-and-agentic-maintenance.md)
  - [0002 — Git 정책 SSOT 및 MySQL 동기화](./adr/0002-git-policy-ssot-and-mysql-sync.md)
  - [0003 — 격리 평가 경계](./adr/0003-isolated-evaluation-boundary.md)
  - [0004 — 백엔드 레이어 아키텍처](./adr/0004-layered-backend-architecture.md)
  - [0005 — 관리자 웹 기반 정책 배포 및 자동 복구](./adr/0005-web-policy-release-and-recovery.md)
  - [0006 — Git 정책 원본과 PolicyRelease 적재](./adr/0006-git-policy-source-and-release-loading.md)
  - [0007 — AI 쪽 일회용 컨테이너 샌드박스와 독립 정답 관문](./adr/0007-container-sandbox-and-answer-key-gate.md)
- **아키텍처 다이어그램 (`assets/`)**
  - [약과 서버 아키텍처 (PNG)](./assets/약과%20서버%20아키텍처.png)
  - [AWS EC2 배포 아키텍처 16x9 (PNG)](<./assets/카드1%20약과%20-%20AWS%20EC2%20배포%20아키텍처%20(16x9).png>)
  - [AI 유지보수 하네스 구조도 16x9 (PNG)](<./assets/카드1%20약과%20-%20AI%20유지보수%20하네스%20구조도%20(16x9).png>)

## 2. 서비스 기획 및 설계 (`planning/`)

- [관리자 규정 유지보수 화면 스토리보드](./planning/admin-maintenance-storyboard.md) — 규정 변경 확인, 수정안 검토, 승인·반려, 반영·복구 화면
- [약과 서비스 콘셉트 수립 및 1 Page Proposal](./planning/약과%20서비스%20콘셉트%20수립%20및%201%20Page%20Proposal.md) — 리프레이밍, 가치 제안 캔버스, 1 Page Proposal 및 피드백 대응
- [약과 서비스 문제 정의 및 사용자 페인포인트 분석서](./planning/약과%20서비스%20문제%20정의%20및%20사용자%20페인포인트%20분석서.md) — As-Is/To-Be 간극, 가설 수립, 인터뷰 설계, 킬러 리스크 돌파 전략
- [약과 서비스 기획서 및 시스템 아키텍처 명세서](./planning/약과%20서비스%20기획서%20및%20시스템%20아키텍처%20명세서.md) — 초기 PRD, 하이브리드 파이프라인, 데이터 모델 초안
- [첫 의약품 판정 화면 흐름 기획](./planning/first-assessment-flow.md) — 첫 조회 안내, 판정 결과 요약, 기존 API 연동 기준
- [약과 서비스 요구사항 정의 및 정보구조(IA) 명세서](<./planning/약과%20서비스%20요구사항%20정의%20및%20정보구조(IA)%20명세서.md>) — MoSCoW FR/NFR, IA 다이어그램, 레이블링 기준
- [약과 서비스 플로우차트 및 화면설계서(스토리보드)](<./planning/약과%20서비스%20플로우차트%20및%20화면설계서(스토리보드).md>) — Happy/Recovery Path, 화면 9종 스토리보드, Gherkin 시나리오
- [약과 서비스 웹 FE 화면 구성 및 고도화 계획서](./planning/약과%20서비스%20웹%20FE%20화면%20구성%20및%20고도화%20계획서.md) — 유사 서비스 벤치마킹, 최신 웹 FE 라우트·화면 설계, AI 문제 해결 도우미(`WEB-03`) 및 관리자 정책 콘솔(`ADM-01`) 계획
- [약과 서비스 디지털콘텐츠 상세 기획서](./planning/약과%20서비스%20디지털콘텐츠%20상세%20기획서.md) — 더블 다이아몬드, 3C·STEEP·SWOT, IA·화면설계 6요소, 스프린트 계획

## 3. 시장·규제·데이터·사례 조사 (`research/`)

- [약과 서비스 시장조사 및 문제 정의서](./research/약과%20서비스%20시장조사%20및%20문제%20정의서.md) — 시장·기술·규제 동향, STEEP·3C·SWOT·STP, 페르소나
- [약과 서비스 해외 의약품 반입 규제 및 적발 사례 조사](./research/약과%20서비스%20해외%20의약품%20반입%20규제%20및%20적발%20사례%20조사.md) — 출국/귀국 적발 사례, 국가별 사전 승인 절차, 공식 포털 링크
- [약과 서비스 공식 데이터 출처 및 내용 리스트업](./research/약과%20서비스%20공식%20데이터%20출처%20및%20내용%20리스트업.md) — 식약처·MHLW·NCD·INCB·FDA·HSA 출처 및 일본 MVP 검증 결과
- [약과 서비스 유사 Agentic AI 유지보수 사례 및 아키텍처 조사](./research/약과%20서비스%20유사%20Agentic%20AI%20유지보수%20사례%20및%20아키텍처%20조사.md) — 해외 의약품 체커, Stripe Minions·AWS·Ramp 등 유사 사례 비교 분석

## 4. 서비스 구현 이력 (`service/`)

제품 구현 때 참고한 기술 설계·조사 문서의 2026-11-30 판입니다. 이후 갱신하지 않으며, 최신 내용은 위 1~3절의 원본을 봅니다. 목록은 [service/README.md](./service/README.md)에 있습니다.

## 5. 에이전트 작업 규칙 (`agents/`)

- [domain.md](./agents/domain.md) — 도메인 문서(`GLOSSARY.md`, `docs/adr/`) 관리 규칙
- [issue-tracker.md](./agents/issue-tracker.md) — GitHub Issues 관리 규칙
- [triage-labels.md](./agents/triage-labels.md) — Triage 라벨 규칙

## 6. 시스템 설명 (`explanation/`)

- [약과 AI 유지보수 시스템 설명](./explanation/약과%20AI%20유지보수%20시스템%20설명.md) — 변경 점검기, Agentic 유지보수 하네스, 유지보수 실행 API, 시험 시나리오를 팀원용으로 한 번에 정리
- [약과 AI 유지보수 시스템 설명 (Word)](./explanation/약과%20AI%20유지보수%20시스템%20설명.docx) — 위 문서의 한국어 Word 파일
- [AI agent explanation (Word, 영문)](./explanation/AI%20agent%20explanation.docx) — 위 문서와 같은 내용을 영문 Word 파일로 정리
