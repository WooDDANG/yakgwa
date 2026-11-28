# Issue tracker: GitHub

이 저장소의 이슈와 spec은 `WooDDANG/yakgwa`의 GitHub Issues에서 관리한다. 모든 작업에는 `gh` CLI를 사용하며, 필요 시 `--repo WooDDANG/yakgwa`로 대상을 명시한다.

## Conventions

- **이슈 등록**: `gh issue create --repo WooDDANG/yakgwa --title "..." --body-file <파일>` (또는 `--body "..."`)을 사용한다.
- **이슈 조회**: `gh issue view <번호> --repo WooDDANG/yakgwa --json number,title,body,labels,comments`를 사용한다.
- **이슈 목록 조회**: `gh issue list --repo WooDDANG/yakgwa --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'`에 적절한 `--label`과 `--state` 필터를 조합해 사용한다.
- **하위 이슈(sub-issue) 연결**: `gh issue create --repo WooDDANG/yakgwa --parent <상위 번호> ...` 또는 등록 후 `gh issue edit <상위 번호> --repo WooDDANG/yakgwa --add-sub-issue <하위 번호>`를 사용한다(`gh` 2.94+). 구버전 `gh`에서는 `gh api --method POST repos/WooDDANG/yakgwa/issues/<상위 번호>/sub_issues -F sub_issue_id=<하위 DB ID>`를 사용한다. sub-issue를 쓸 수 없을 때는 하위 이슈 본문 최상단에 `Part of #<상위 번호>`를 적는다.
- **차단 관계(Blocking)**: GitHub native issue dependencies를 표준 표현으로 사용한다. `gh issue create --repo WooDDANG/yakgwa --blocked-by <번호>,<번호> ...` 또는 `gh issue edit <하위 번호> --repo WooDDANG/yakgwa --add-blocked-by <선행 번호>`를 사용한다(`gh` 2.94+). 구버전 `gh`에서는 `gh api --method POST repos/WooDDANG/yakgwa/issues/<하위 번호>/dependencies/blocked_by -F issue_id=<선행 DB ID>`를 사용하며, `<선행 DB ID>`는 `gh api repos/WooDDANG/yakgwa/issues/<번호> --jq .id`로 얻는 숫자 database ID다(`#번호`나 `node_id`가 아님). dependency를 쓸 수 없을 때는 본문 최상단에 `Blocked by: #<번호>, #<번호>`를 적는다. 모든 선행 이슈가 닫히면 작업을 시작할 수 있다.
- **미해결 선행 이슈 수 조회**: `gh api repos/WooDDANG/yakgwa/issues/<번호> --jq .issue_dependencies_summary.blocked_by`를 사용한다(열린 선행 이슈만 집계하며 `0`이면 착수 가능). `gh issue view <번호> --json blockedBy`는 닫힌 이슈도 포함하므로 `--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`로 필터링한다.
- **댓글 작성**: `gh issue comment <번호> --repo WooDDANG/yakgwa --body-file <파일>` (또는 `--body "..."`)을 사용한다.
- **라벨 변경**: `gh issue edit <번호> --repo WooDDANG/yakgwa --add-label "..."` 또는 `--remove-label "..."`을 사용한다.
- **이슈 닫기**: 먼저 `gh issue comment <번호> --repo WooDDANG/yakgwa --body "..."`로 처리 이유를 남긴 뒤 `gh issue close <번호> --repo WooDDANG/yakgwa`를 실행한다(이미 닫힌 이슈에서 `gh issue close --comment`는 댓글을 누락할 수 있음).

저장소는 `git remote -v`로 추론할 수 있으나, 이슈는 반드시 사용자 소유 저장소(`WooDDANG/yakgwa`)에만 등록한다. `mattpocock/skills` 등 외부 원본 저장소에는 절대 등록하지 않는다. 세션에서 처음 `gh issue create`를 실행하기 전에 `gh repo view WooDDANG/yakgwa --json nameWithOwner`로 대상을 확인한다.

- **실행 환경 참고**: `gh` CLI는 로컬 인증 설정 파일(`~/.config/gh`) 접근을 필요로 한다. 단순 읽기 조회(이슈 목록·파일 확인)는 GitHub MCP를 활용하거나 필요한 필드만 `--json`/`--jq`로 좁혀 조회해 불필요한 출력과 재시도를 줄인다.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(외부 PR을 기능 요청 triage 큐로 다룰 때만 `yes`로 변경한다. `/triage`가 이 플래그를 읽는다.)_

`yes`로 설정된 경우 PR도 이슈와 같은 라벨·상태로 처리한다.

- **PR 조회**: `gh pr view <번호>`, 이어서 `gh pr view <번호> --comments` (비TTY 환경에서 `--comments`는 본문 없이 댓글만 출력함), diff는 `gh pr diff <번호>`로 확인한다.
- **외부 PR 목록 조회**: `gh api --paginate 'repos/WooDDANG/yakgwa/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`
- **댓글 / 라벨 / 닫기**: `gh pr comment`, `gh pr edit --add-label` / `--remove-label`, `gh pr close`를 사용한다.

GitHub은 이슈와 PR이 번호 공간을 공유하므로 `#42` 같은 번호만 주어지면 `gh pr view 42`로 먼저 확인하고 없으면 `gh issue view 42`로 조회한다.

## When a skill says "publish to the issue tracker"

`WooDDANG/yakgwa`에 GitHub 이슈를 생성한다.

## When a skill says "fetch the relevant ticket"

위 **이슈 조회** 규칙에 따라 해당 번호의 이슈를 읽는다.

## Wayfinding operations

`/wayfinder`에서 사용한다. 하나의 **map** 이슈와 여러 **child** 티켓 이슈로 구성한다.

- **Map**: Notes / Decisions-so-far / Fog를 담는 단일 이슈에 `wayfinder:map` 라벨을 붙인다(`gh issue create --repo WooDDANG/yakgwa --label wayfinder:map`).
- **Child ticket**: map 이슈의 GitHub sub-issue로 연결한다(sub-issue 미지원 시 map 본문 태스크 리스트에 추가하고 child 본문 최상단에 `Part of #<map>` 표기). 종류에 따라 `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`, `wayfinder:task` 중 하나의 라벨을 붙이며, 착수 시 담당자를 할당한다.
- **Blocking**: 위 Conventions의 **차단 관계(Blocking)** 규칙을 따른다.
- **Frontier query**: map의 열린 child 이슈 중 미해결 선행 이슈와 담당자가 없는 첫 번째 이슈를 선택한다(map 순서 우선).
- **Claim**: 작업 시작 시 가장 먼저 `gh issue edit <번호> --repo WooDDANG/yakgwa --add-assignee @me`를 실행한다.
- **Resolve**: `gh issue comment <번호> --repo WooDDANG/yakgwa --body "<결론>"` 후 `gh issue close <번호> --repo WooDDANG/yakgwa`로 닫고, map의 Decisions-so-far에 결론 요약과 해당 댓글 링크를 추가한다.
