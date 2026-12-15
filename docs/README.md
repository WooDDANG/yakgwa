# Yakgwa (약과) 문서 인덱스

이 디렉터리는 약과(YakGwa) 프로젝트의 현행 아키텍처·기획·규제 조사·평가 보고서·에이전트 작업 규칙 문서를 관리합니다.

## 1. 아키텍처 및 설계 (`architecture/`, `adr/`, `assets/`)

- [약과(Yakgwa) 유저 플로우 및 FE · BE · AI 전체 동작 구조](./architecture/system-flows-and-architecture.md) — 실제 코드 기반 End-to-End 아키텍처, 여행자·관리자 유저 플로우, FE·BE·AI 동작 구조 Mermaid 다이어그램
- [약과 (YakGwa) FE-BE API 명세서](./api-spec.md) — FE 화면 계획과 BE 코드 기준 합의 API 계약 (원문 인용, 필요 절차, 출처 점검 내역 포함)
- [판정 엔진 리팩토링 기준선](./architecture/refactoring-baseline.md) — 현행 판정 golden fixture, 정책 파일 매핑, 정책 릴리스·시행일·기준 커밋 의존성 조사표(#494)
- [판정 엔진 리팩토링 기준선](./architecture/refactoring-baseline.md) — 현행 판정 golden fixture, 정책 파일 매핑, 정책 릴리스·시행일·기준 커밋 의존성 조사표(#494)
- [현재 정책 일회성 이행 절차](./architecture/current-policy-migration.md) — 백업, 현재 적용 집합 확인, 적재, 단일 쓰기 원칙(#497)
- [백엔드 코드 가이드](./architecture/backend-guide.md) — ADR-0004 기반 BE 레이어별 책임·의존 방향·호환성 체크리스트
- [약과 전체 백엔드 ERD](./architecture/backend-erd.md) ([핵심 테이블 VS Code ERD Editor 파일](./architecture/backend-erd.erd.json)) — 단일 MySQL DB **57개 테이블**(핵심 운영 18 + 일본 참조 데이터 16 + 일본 판정 설계·검수 기록 23)
- [약과 글로벌 여행객 의약품 규제 시스템 구현 설계서](./architecture/global-regulatory-architecture.md) — 국제 자료 기반 공통 도메인·입력 계약, 나라별 JSON 확장, 실제 BE 대상 AI 규정 유지보수(명세 #271)
- [일본 규정 교체 전후 판정 비교 (#461)](./japan-curated-rules-before-after.md) — 식약처 카탈로그 정상 품목 35,173개(전체 42,677개) 대상 일본 확정 규칙 38건(규정 파일 44개) 교체 전후 판정·절차 변화 분석 보고서
- **ADR (`adr/`)**
  - [0001 — 결정론적 판단 엔진과 Agentic AI 유지보수 분리](./adr/0001-deterministic-engine-and-agentic-maintenance.md)
  - [0002 — Git 정책 SSOT 및 MySQL 동기화](./adr/0002-git-policy-ssot-and-mysql-sync.md)
  - [0003 — 격리 평가 경계](./adr/0003-isolated-evaluation-boundary.md)
  - [0004 — 백엔드 레이어 아키텍처](./adr/0004-layered-backend-architecture.md)
  - [0005 — 관리자 웹 기반 정책 배포 및 자동 복구](./adr/0005-web-policy-release-and-recovery.md)
  - [0006 — Git 정책 원본과 PolicyRelease 적재](./adr/0006-git-policy-source-and-release-loading.md)
  - [0007 — AI 쪽 일회용 컨테이너 샌드박스와 독립 정답 관문](./adr/0007-container-sandbox-and-answer-key-gate.md)
  - [0008 — 추가 질문은 판단 기준이 필요한 입력을 선언해 판정 엔진이 만든다](./adr/0008-rule-declared-follow-up-questions.md)
  - [0009 — 판정 계약의 원본은 BE Zod이고 JSON Schema는 생성물이다](./adr/0009-be-zod-contract-source.md)
  - [0010 — 판정 세션이 정책 버전을 고정하고 버전이 바뀌면 409로 알린다](./adr/0010-judgement-session-pins-policy-version.md)
  - [0011 — 모든 출처 레코드의 원본은 BE이고 AI는 BE 출처 ID만 쓴다](./adr/0011-be-owns-source-records.md)
  - [0012 — 규정 변경의 시행일은 근거 출처 문서의 최신 업데이트 일자로 정한다](./adr/0012-effective-date-from-source-update-date.md)
  - [0013 — 반입 판정 상태와 필요 절차를 독립적으로 반환](./adr/0013-assessment-required-procedures.md)
  - [0014 — 식약처 카탈로그 판정용 필드는 파생값만 MySQL에 적재한다](./adr/0014-mfds-catalog-derived-fields-in-mysql.md)
  - [0015 — 식약처 성분 연결표는 정책 원본 JSON이 정본이고, 연결되지 않은 성분은 판단 보류다](./adr/0015-mfds-ingredient-links.md)
  - [0016 — 일본 참조 데이터는 정책 JSON이 정본이고 정책 버전마다 묶음으로 MySQL에 적재한다](./adr/0016-jp-reference-data.md)
  - [0017 — 판정 설계·검수 기록은 일본 참조 데이터와 같은 묶음으로 두고 엔진은 읽지 않는다](./adr/0017-jp-design-records.md)
- **아키텍처 다이어그램 (`assets/`)**
  - [약과 서버 아키텍처 (PNG)](./assets/약과%20서버%20아키텍처.png)
  - [AWS EC2 배포 아키텍처 16x9 (PNG)](<./assets/카드1%20약과%20-%20AWS%20EC2%20배포%20아키텍처%20(16x9).png>)
  - [AI 유지보수 하네스 구조도 16x9 (PNG)](<./assets/카드1%20약과%20-%20AI%20유지보수%20하네스%20구조도%20(16x9).png>)

## 2. 현행 화면 기획 (`planning/`)

- [약과 서비스 웹 FE 화면 구성 및 고도화 계획서](./planning/약과%20서비스%20웹%20FE%20화면%20구성%20및%20고도화%20계획서.md) — 유사 서비스 벤치마킹, 최신 웹 FE 라우트·화면 설계, AI 문제 해결 도우미(`WEB-03`) 및 관리자 정책 콘솔(`ADM-01`) 계획
- [첫 의약품 판정 화면 흐름 기획](./planning/first-assessment-flow.md) — 첫 조회 안내, 판정 결과 요약, 기존 API 연동 기준
- [관리자 규정 유지보수 화면 스토리보드](./planning/admin-maintenance-storyboard.md) — 규정 변경 확인, 수정안 검토, 승인·반려, 반영·복구 화면

## 3. 시스템 설명 및 발표 자료 (`explanation/`, `presentation/`)

- [약과 프로젝트 발표 자료 (HTML 슬라이드, 14장)](./presentation/index.html) — 브라우저에서 바로 여는 정적 HTML 덱(`← →` 이동, `S` 발표자 모드·한국어 대본·타이머, `T` 5종 테마 전환, `O` 전체 목록, `F` 전체화면)
- [약과 AI 유지보수 시스템 설명](./explanation/약과%20AI%20유지보수%20시스템%20설명.md) — 변경 점검기, Agentic 유지보수 하네스(표준 로직 유형 갈래·실제 BE 독립 정답 관문·출처 점검 내역), 유지보수 실행 API, 평가 결과를 팀원용으로 한 번에 정리
- [약과 AI 유지보수 시스템 설명 (Word)](./explanation/약과%20AI%20유지보수%20시스템%20설명.docx) — 위 문서의 한국어 Word 파일(2026-12-08 기준)
- [AI agent explanation (Word, 영문)](./explanation/AI%20agent%20explanation.docx) — 위 문서의 영문 Word 파일(2026-12-08 기준)

## 4. 시장·규제·데이터·사례 조사 (`research/`)

- [약과 서비스 시장조사 및 문제 정의서](./research/약과%20서비스%20시장조사%20및%20문제%20정의서.md) — 시장·기술·규제 동향, STEEP·3C·SWOT·STP, 페르소나
- [약과 서비스 해외 의약품 반입 규제 및 적발 사례 조사](./research/약과%20서비스%20해외%20의약품%20반입%20규제%20및%20적발%20사례%20조사.md) — 출국/귀국 적발 사례, 국가별 사전 승인 절차, 공식 포털 링크
- [약과 서비스 공식 데이터 출처 및 내용 리스트업](./research/약과%20서비스%20공식%20데이터%20출처%20및%20내용%20리스트업.md) — 식약처·MHLW·NCD·INCB·FDA·HSA 출처 및 일본 MVP 검증 결과
- [약과 서비스 유사 Agentic AI 유지보수 사례 및 아키텍처 조사](./research/약과%20서비스%20유사%20Agentic%20AI%20유지보수%20사례%20및%20아키텍처%20조사.md) — 해외 의약품 체커, Stripe Minions·AWS·Ramp 등 유사 사례 비교 분석
- [TypeScript + Express 백엔드의 MVC 구조](./research/TypeScript%20Express%20MVC%20아키텍처%20조사.md) — Express 라우팅과 계층 배치 조사
- [일본 개인 휴대 반입 의약품 종합 조사](./research/japan-personal-medication-import.md) — 일본 개인 휴대 반입 기준·절차 종합 정리
- [일본 입국 데모 품목과 정책 근거](./research/japan-demo-policy-evidence.md) — 일본 입국 시연 품목·정책 근거 정리(#51)
- **일본 규정 조사 (`research/japan-rules/`)**
  - [171 — 일본 개인 휴대 반입 의약품의 수량 기준과 수입확인증 절차](./research/japan-rules/171-period-limit.md)
  - [172 — 일본 향정신성의약품 휴대 입국 기준 조사](./research/japan-rules/172-psychotropics.md)
  - [173 — 슈도에페드린·에페드린 함유 의약품의 일본 각성제 원료 판단 기준](./research/japan-rules/173-stimulant-precursors.md)
  - [174 — 일본 개인 휴대 반입 금지 의약품 성분 조사](./research/japan-rules/174-prohibited.md)
  - [192 — 일본 데모 품목 7개의 허가 1일 최대 복용량과 일본 목적지 분류 근거](./research/japan-rules/192-demo-item-data.md)
  - [194 — 처방 없이 산 각성제 원료 기준 초과 일반의약품의 일본 휴대 수입 허가 가능성](./research/japan-rules/194-otc-precursor-permit.md)
  - [195 — 일본 마약 성분과 휴대 수입 허가 조사](./research/japan-rules/195-narcotics.md)
- **AI 분류·유지보수 입출력 조사 (`research/ai-classification/`)**
  - [197 — AI 유지보수 하네스(ai/)와 BE(be/)의 유지보수 입출력](./research/ai-classification/197-harness-flow.md)
  - [198 — 검토 사례를 참조 사례와 평가 사례로 나누는 방법 조사](./research/ai-classification/198-case-split.md)

## 5. 에이전트 작업 규칙 (`agents/`)

- [domain.md](./agents/domain.md) — 도메인 문서(`GLOSSARY.md`, `docs/adr/`) 관리 규칙
- [issue-tracker.md](./agents/issue-tracker.md) — GitHub Issues 관리 규칙
- [run-app.md](./agents/run-app.md) — 에이전트용 BE·FE 앱 실행 방법(`pnpm dev:be`, `pnpm dev:fe`, `pnpm app`)
- [triage-labels.md](./agents/triage-labels.md) — Triage 라벨 규칙
- [worktree.md](./agents/worktree.md) — 세션 전용 worktree 생성·검토·병렬 작업·정리 규칙

## 6. 아카이브 (`archive/`)

초기 기획(과목 산출물·초안)과 완료된 초기 데모·실행 계획 문서는 [archive/README.md](./archive/README.md)에 보관합니다.
