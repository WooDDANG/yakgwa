# GitHub Issues

이슈와 spec은 `WooDDANG/yakgwa`의 GitHub Issues에서 관리한다. 아래 명령의 `gh issue` 뒤에 `--repo WooDDANG/yakgwa`를 붙여 대상을 명시한다. 세션에서 처음 이슈를 만들기 전에 `gh repo view WooDDANG/yakgwa --json nameWithOwner`로 대상을 확인한다.

## 이슈 작업

- 등록 또는 게시에는 `gh issue create --title <제목> --body-file <파일>`을 사용한다.
- 조회에는 `gh issue view <번호> --json number,title,body,labels,comments`를 사용한다.
- 목록에는 `gh issue list --state <open|closed|all> --json number,title,body,labels,comments`를 사용한다. 라벨을 기준으로 좁힐 때는 `--label <라벨>`을 추가한다.
- 하위 이슈는 `gh issue create --parent <상위 번호>`로 등록한다. 기존 이슈는 `gh issue edit <상위 번호> --add-sub-issue <하위 번호>`로 연결한다.
- 차단 관계는 GitHub issue dependency로 기록한다. 등록 시에는 `gh issue create --blocked-by <선행 번호>`를, 등록 후에는 `gh issue edit <번호> --add-blocked-by <선행 번호>`를 사용한다. 모든 선행 이슈가 닫히면 작업을 시작할 수 있다.
- 미해결 선행 이슈 수는 `gh api repos/WooDDANG/yakgwa/issues/<번호> --jq '.issue_dependencies_summary.blocked_by'`로 조회한다.
- 댓글에는 `gh issue comment <번호> --body-file <파일>`을 사용한다. 이슈를 닫을 때는 처리 이유를 댓글로 남긴 뒤 `gh issue close <번호>`를 실행한다.
- 라벨은 `gh issue edit <번호> --add-label <라벨>` 또는 `gh issue edit <번호> --remove-label <라벨>`로 변경한다.

## Triage 대상

**PRs as a request surface: no.**

## Wayfinding

- Notes, Decisions-so-far, Fog를 담은 상위 이슈 하나에 `wayfinder:map` 라벨을 붙인다.
- 결정 티켓은 상위 이슈의 하위 이슈로 등록한다. 종류에 따라 `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`, `wayfinder:task` 라벨 중 하나를 사용한다.
- 상위 이슈의 하위 이슈 중 열린 상태이고 미해결 선행 이슈와 담당자가 없는 첫 티켓을 선택한다. 작업을 시작할 때 `gh issue edit <번호> --add-assignee @me`로 담당자를 지정한다.
- 결론을 댓글로 남기고 티켓을 닫는다. 상위 이슈의 Decisions-so-far에 결론 요약과 해당 댓글 링크를 추가한다.
