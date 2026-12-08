# worktree 작업 (에이전트용)

[AGENTS.md](../../AGENTS.md)의 "세션 전용 worktree" 규칙을 실행하는 방법이다.

## 만들기

```bash
git fetch origin
git worktree add .claude/worktrees/<이름> -b <브랜치> origin/main
cd .claude/worktrees/<이름>
pnpm setup:git
```

- 기준은 로컬 `main`이 아니라 `origin/main`이다. 낡은 `main`에서 따면 합칠 때 충돌이 난다.
- `pnpm setup:git`은 훅 폴더(`.husky/_`)를 만든다. 이 폴더는 생성물이라 새 worktree에는 없고, 없으면 git이 `commit-msg`·`pre-commit`·`pre-merge-commit`·`post-merge`·`pre-push` 훅을 **조용히 하나도 실행하지 않는다**. `pnpm check:git`이 이 상태를 알려 준다.
- Python은 `cd ai && uv sync --locked`로 환경을 만든다.

## 커밋

- 제목은 Conventional Commits다. 합치기 커밋 제목은 `Merge branch '<브랜치>'`처럼 `Merge `로 시작한다(commitlint가 무시한다). `merge:`는 허용된 타입이 아니라 CI의 Conventional Commits 검사가 실패한다.
- 쉘에서 제목을 만들 때 변수 바로 뒤에 한글을 붙이면(`$b를`) 변수 이름으로 읽힐 수 있으니 `${b}를`처럼 중괄호로 감싼다.
- 도커 컨테이너를 띄우는 시험(`repo_runner`·`docker` 표시)은 요청할 때만 돈다. [ai/README.md](../../ai/README.md)를 본다.

## 검토와 보고

- `/code-review <수준> origin/main..HEAD`처럼 **범위를 명시한다**. 범위를 주지 않으면 worktree가 아니라 저장소 루트 checkout을 검토할 수 있다.
- 최종 보고에는 `git log -1 --format='%h %s'`의 출력, 전체 시험 결과 줄(예: `731 passed, 10 skipped`), 완료 기준별 충족 여부(확인하지 못한 것은 이유와 함께)를 붙인다.

## 병렬로 나눌 때

사용자가 병렬을 요청했을 때만 나눈다. 선행 이슈가 없고 서로 다른 영역을 고치는 티켓만, 티켓마다 worktree 하나와 에이전트 하나를 쓴다. 합칠 때 겹치는 파일은 `ai/README.md`처럼 문서가 많다.

에이전트에게는 이 문서를 가리키고 티켓 번호와 브랜치만 바꿔 아래 틀을 쓴다.

```text
저장소 `<경로>`의 이슈 #<번호>를 구현한다. `gh issue view <번호>`로 본문과 완료 기준을 읽고 제목을 한 줄로 밝힌다.
- worktree: docs/agents/worktree.md의 "만들기"대로 `.claude/worktrees/<이름>`, 브랜치 `ticket/<번호>-<slug>`.
- 범위 밖 파일은 고치지 않는다. 다른 에이전트가 같은 저장소에서 #<다른 번호들>을 구현 중이다.
- 실제 LLM 모델과 외부 사이트는 호출하지 않는다(가짜 클라이언트와 보관본으로 시험한다).
- 새 이슈를 만들지 않는다. 발견한 빈틈은 최종 보고에 한 번에 적는다. push와 PR은 하지 않는다.
- 진행: 가능한 곳은 `tdd`로, 끝나면 `code-review`(범위 명시)를 돌려 맞는 지적을 고치고 커밋한다.
- 최종 보고: 위 "검토와 보고"의 항목.
```

## 막힌 명령

`be/tests/evaluation/` 규칙에 걸린 명령은 **명령 전체가 실행되지 않는다**. 같은 줄에 `git commit`이 있어도 함께 취소되니, 막힌 뒤에는 `git log -1`로 커밋이 됐는지부터 확인한다. 저장소 전체를 훑는 `grep -r`·`find`에는 `--exclude-dir=evaluation`을 붙이고, 커밋은 검색과 따로 실행한다.

## 정리

```bash
pnpm worktree:prune            # 목록만 본다
pnpm worktree:prune --apply    # 정리 대상만 지운다(로컬 브랜치는 남긴다)
```

`origin/main`에 이미 들어갔고, 변경이 없고, 잠기지 않았고, 24시간 넘게 쓰지 않은 `.claude/worktrees/` 아래의 worktree만 대상이다(`--min-age-hours N`으로 바꾼다). 방금 `origin/main`에서 만든 worktree는 병합된 것처럼 보이므로 마지막 사용 시각으로 거른다. 스쿼시 병합한 브랜치는 병합된 것으로 보이지 않아 남는다. 폴더를 손으로 지워 등록만 남은 worktree는 `폴더 없음`으로 남기니 `git worktree prune`으로 정리한다.
