# AGENTS.md

## 전역 작성 언어

사용자 응답, 진행 상황 설명, 문서, 코드 주석, 커밋 메시지의 설명 문장은 한국어로 작성한다. 전문 용어, 제품·라이브러리·도구 이름, 코드 식별자, 명령어, API 이름, 원문 인용과 표준 표기는 원어를 유지한다. 커밋 메시지는 Conventional Commits를 따르고 타입과 scope는 원어로, 설명은 한국어로 작성한다.

## 접근 금지 경로

`be/tests/evaluation/`(독립 정답 평가 테스트)과 실제 `.env` 파일(`.env.example` 제외)은 읽거나 고치지 않는다. 평가 기준 변경은 사람이 직접 한다. Claude Code에서는 `.claude/settings.json`의 deny 규칙과 `.claude/hooks/guard-protected-paths.mjs`가 이를 강제한다.

## 세션 전용 worktree

에이전트 세션은 각자 `.claude/worktrees/<이름>`(이름은 작업 브랜치의 `/`를 `-`로 바꾼 값, 예: `ticket-152-worktree-guide`)에 전용 worktree를 만들어 시작하고, 브랜치 전환은 자기 worktree 안에서만 한다. 다른 세션이 쓰는 worktree의 브랜치는 그 세션의 것으로 둔다. `git fetch` 뒤 `origin/main`에서 만들고 `pnpm setup:git`으로 훅을 설치한다. 이슈는 기본적으로 하나씩 차례로 진행하고, 사용자가 병렬을 요청하면 선행 이슈가 없고 서로 다른 영역을 고치는 티켓만 티켓마다 worktree로 나눈다. 만들기·병렬 지시서 틀·검토·정리는 [docs/agents/worktree.md](docs/agents/worktree.md)를 참고한다.

## 앱 실행

worktree에서 BE·FE를 띄울 때는 환경 변수 파일을 읽지 말고 `pnpm dev:be`·`pnpm dev:fe`·`pnpm app <대상>`을 쓴다. [docs/agents/run-app.md](docs/agents/run-app.md)를 참고한다.

## Agent skills

### Issue tracker

이슈와 spec은 `WooDDANG/yakgwa`의 GitHub Issues에서 `gh` CLI로 관리한다. [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md)를 참고한다.

### Triage labels

다섯 가지 표준 triage 역할(`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`)을 기본 라벨명 그대로 사용한다. [docs/agents/triage-labels.md](docs/agents/triage-labels.md)를 참고한다.

### Domain docs

저장소 전체를 single-context(`GLOSSARY.md` + `docs/adr/`)로 관리한다. [docs/agents/domain.md](docs/agents/domain.md)를 참고한다.
