"""승인 판정(#340)을 받은 Delta v2를 정책 원본의 규정 파일에 적용해 DATA 수정안을 만든다(#288).

정책 원본은 저장소의 data/policies/를 임시 Git 저장소에 복사한 사본에 적용한다(저장소는 읽기만
한다). 원문 스냅샷은 임시 폴더의 점검기 저장소에 만든 가상 원문이고, 바꾸는 값은 시험용이며 실제
규정이 아니다.
"""

import copy
import json
import shutil
import subprocess

import pytest
from test_delta_v2 import FIXTURES, LIMITS_URL, POLICIES, load, save

from checker.store import SnapshotStore
from core.admission import admit
from core.delta_apply import DATA_POINTERS, DataProposal, apply_delta, dump
from core.target import REPO, repo_snapshot

ZOLPIDEM = "data/policies/regulations/JP/jp-psychotropic-zolpidem.json"
CANNABINOID_REVIEW = "data/policies/regulations/JP/jp-cannabinoid-review.json"
PRESCRIPTION_DAYS = "data/policies/regulations/JP/jp-days-supply-prescription.json"
ROWS = [{"key": "zolpidem", "aliases": ["zolpidem"], "text": "시험용 행: Zolpidem 150mg"}]


def git(root, *args) -> str:
    return subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@example.test", *args],
        cwd=root,
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


@pytest.fixture
def repo(tmp_path):
    """저장소 정책 원본을 복사해 커밋한 임시 Git 저장소. (경로, 기준 커밋)"""
    root = tmp_path / "repo"
    shutil.copytree(POLICIES, root / "data" / "policies")
    git(root, "init", "-q")
    git(root, "add", ".")
    git(root, "commit", "-q", "-m", "base")
    return root, git(root, "rev-parse", "HEAD")


@pytest.fixture
def store(tmp_path) -> SnapshotStore:
    store = SnapshotStore(tmp_path / "state")
    save(store, "ncd-psychotropic-limits", LIMITS_URL, ["표 밖의 글"], ROWS)
    return store


def apply(delta, store, root=REPO, *, commit=None) -> DataProposal:
    """기준 커밋(기본은 delta의 basePolicyCommit) 사본으로 승인 판정을 받아 적용한다."""
    commit = commit or delta["basePolicyCommit"]
    admission = admit(delta, store, repo_snapshot(root, commit), commit=commit)
    return apply_delta(admission)


def regulation(root, path) -> dict:
    return json.loads((root / path).read_text(encoding="utf-8"))


def approvable(store, base, op="UPDATE", **fields) -> dict:
    """근거가 원문 스냅샷에서 찾아지고, 시행일을 확인했고, 미해결 질문이 없는 delta."""
    state, _ = store.load("ncd-psychotropic-limits")
    delta = {
        "contractVersion": "2.0.0",
        "id": "D1",
        "op": op,
        "jurisdiction": "JP",
        "regulatoryArea": "CONTROLLED_SUBSTANCE",
        "basePolicyCommit": base,
        "evidence": [
            {
                "sourceId": "ncd-psychotropic-limits",
                "snapshotSha256": state.raw_sha256,
                "locator": "row:zolpidem",
                "excerpt": "Zolpidem 150mg",
            }
        ],
        "effectiveDateStatus": "CONFIRMED",
        "effectiveDate": "2027-01-01",
        "unresolvedQuestions": [],
        "hypothetical": False,
        **fields,
    }
    if op == "UPDATE" and "targetRuleId" in delta:
        rule_id = delta["targetRuleId"]
        delta["beforeRuleRef"] = f"data/policies/regulations/JP/{rule_id}.json"
    if op == "ADD" and "targetRuleId" in delta:
        # 후보 규정의 시행일은 delta의 시행일과 같다(#326)
        delta["proposedChanges"][0]["after"] = {
            **delta["proposedChanges"][0]["after"],
            "effectiveFrom": delta["effectiveDate"],
        }
    return delta


def update(store, base, rule_id, *changes) -> dict:
    return approvable(
        store,
        base,
        targetRuleId=rule_id,
        proposedChanges=[{"path": p, "before": b, "after": a} for p, b, a in changes],
    )


def applies(root, proposal) -> None:
    """diff가 기준 커밋의 작업 트리에 그대로 적용된다(작업 트리는 바꾸지 않는다)."""
    patch = root / "proposal.diff"
    patch.write_text(proposal.diff, encoding="utf-8")
    git(root, "apply", "--check", str(patch))


# 기존 수치·성분군·분류별 규칙 변경이 DATA 수정안이 된다(AI02) --------------------------
@pytest.mark.parametrize(
    ("path", "change"),
    [
        (ZOLPIDEM, ("/parameters/maximum", 300, 150)),  # 기존 수치 변경
        (
            CANNABINOID_REVIEW,  # 성분군 변경
            ("/target/ingredients", ["dronabinol", "nabiximols"], ["dronabinol"]),
        ),
        (PRESCRIPTION_DAYS, ("/parameters/maxDays", 30, 14)),  # 분류별 규칙 변경
    ],
    ids=["value", "ingredients", "classification"],
)
def test_existing_value_and_ingredient_changes_become_data_proposals(repo, store, path, change):
    root, base = repo
    rule_id = path.rsplit("/", 1)[-1].removesuffix(".json")
    original = (root / path).read_bytes()

    proposal = apply(update(store, base, rule_id, change), store, root)

    assert proposal.status == "UNVALIDATED", proposal.reasons
    assert list(proposal.files) == [path]
    after = json.loads(proposal.files[path])
    pointer, _, new = change
    *_, key = pointer.split("/")
    assert (after["parameters"] if pointer.startswith("/parameters") else after["target"])[
        key
    ] == new
    before = regulation(root, path)
    assert {k: v for k, v in after.items() if k not in ("parameters", "target")} == {
        k: v for k, v in before.items() if k not in ("parameters", "target")
    }
    applies(root, proposal)
    assert (root / path).read_bytes() == original  # 작업 트리에는 쓰지 않는다


def test_a_value_change_touches_only_its_own_line(repo, store):
    root, base = repo
    delta = update(store, base, "jp-days-supply-other", ("/parameters/maxDays", 60, 30))
    diff = apply(delta, store, root).diff
    lines = [line for line in diff.splitlines() if line[:1] in ("-", "+")]
    assert lines[2:] == ['-    "maxDays": 60,', '+    "maxDays": 30,']  # 앞의 둘은 파일 이름


def test_files_are_written_in_the_repository_format():
    """정책 원본을 읽어 그대로 다시 쓰면 바이트까지 같다(저장소 서식 검사를 통과하는 글).

    일본 참조 데이터(jp-reference)는 저장소 서식 검사에서 뺀 폴더라 보지 않는다(.prettierignore).
    """
    paths = [p for p in sorted(POLICIES.rglob("*.json")) if "jp-reference" not in p.parts]
    assert paths
    for path in paths:
        assert dump(json.loads(path.read_bytes())) == path.read_bytes(), path.name


@pytest.mark.parametrize(
    ("word", "one_line"),
    [("a" * 64, True), ("a" * 65, False), ("가" * 32, True), ("가" * 33, False)],
    ids=["80칸", "81칸", "한글 80칸", "한글 82칸"],
)
def test_a_list_takes_one_line_only_when_it_fits(word, one_line):
    text = dump({"target": {"list": [word]}}).decode("utf-8")
    assert (f'    "list": ["{word}"]\n' in text) is one_line
    assert (f'    "list": [\n      "{word}"\n    ]\n' in text) is not one_line


def test_add_creates_the_whole_candidate_regulation(repo, store):
    root, base = repo
    candidate = regulation(root, ZOLPIDEM)
    candidate["target"]["ingredients"] = ["testamine"]
    delta = approvable(
        store,
        base,
        op="ADD",
        targetRuleId="jp-psychotropic-testamine",
        beforeRuleRef=None,
        proposedChanges=[{"path": "", "before": None, "after": candidate}],
    )
    proposal = apply(delta, store, root)
    assert proposal.status == "UNVALIDATED"
    path = "data/policies/regulations/JP/jp-psychotropic-testamine.json"
    assert json.loads(proposal.files[path]) == {**candidate, "effectiveFrom": "2027-01-01"}
    assert "new file mode 100644" in proposal.diff
    applies(root, proposal)


def removal(store, base, before, removal) -> dict:
    return approvable(
        store,
        base,
        op="REMOVE",
        targetRuleId="jp-psychotropic-zolpidem",
        beforeRuleRef=ZOLPIDEM,
        removal=removal,
        proposedChanges=[{"path": "", "before": before, "after": None}],
    )


def test_remove_with_repeal_basis_deletes_the_regulation_file(repo, store):
    root, base = repo
    delta = removal(store, base, regulation(root, ZOLPIDEM), {"basis": "REPEALED"})
    proposal = apply(delta, store, root)
    assert proposal.status == "UNVALIDATED"
    assert proposal.files == {ZOLPIDEM: None}
    applies(root, proposal)


def test_remove_replaced_by_a_missing_regulation_is_escalated(repo, store):
    root, base = repo
    basis = {"basis": "REPLACED", "replacedBy": "jp-psychotropic-zolpidem-2027"}
    delta = removal(store, base, regulation(root, ZOLPIDEM), basis)
    proposal = apply(delta, store, root)
    assert proposal.status == "ESCALATED"
    assert proposal.reasons == ["대체 규정 jp-psychotropic-zolpidem-2027가 기준 커밋에 없다"]


# 기준 커밋과 다른 before는 사람 확인 필요 ---------------------------------------------
def test_before_that_differs_from_the_base_commit_is_escalated(repo, store):
    root, base = repo
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 250, 150))
    proposal = apply(delta, store, root)
    assert proposal.status == "ESCALATED"
    assert proposal.reasons == [
        "before가 기준 커밋의 값과 다르다(낡은 delta): /parameters/maximum(기준 커밋 300)"
    ]
    assert proposal.files == {} and proposal.diff == ""


def test_before_is_compared_with_the_base_commit_not_the_latest_file(repo, store):
    root, base = repo
    data = regulation(root, ZOLPIDEM)
    data["parameters"]["maximum"] = 250
    (root / ZOLPIDEM).write_text(json.dumps(data), encoding="utf-8")
    git(root, "commit", "-q", "-am", "later")
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 250, 150))
    assert apply(delta, store, root).status == "ESCALATED"
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    assert apply(delta, store, root).status == "UNVALIDATED"


@pytest.mark.parametrize(
    ("op", "reason"),
    [
        (
            "ADD",
            "기준 커밋에 data/policies/regulations/JP/jp-psychotropic-zolpidem.json가 이미 있다",
        ),
        ("REMOVE", "before가 기준 커밋의 data/policies/regulations/JP/"),
    ],
)
def test_add_over_an_existing_file_or_stale_remove_is_escalated(repo, store, op, reason):
    root, base = repo
    current = regulation(root, ZOLPIDEM)
    if op == "ADD":
        delta = approvable(
            store,
            base,
            op="ADD",
            targetRuleId="jp-psychotropic-zolpidem",
            beforeRuleRef=None,
            proposedChanges=[{"path": "", "before": None, "after": current}],
        )
    else:
        stale = copy.deepcopy(current)
        stale["parameters"]["maximum"] = 250
        delta = removal(store, base, stale, {"basis": "REPEALED"})
    proposal = apply(delta, store, root)
    assert proposal.status == "ESCALATED"
    assert proposal.reasons[0].startswith(reason)


def test_update_of_a_missing_regulation_is_escalated(repo, store):
    root, base = repo
    delta = update(store, base, "jp-unknown", ("/parameters/maximum", 1, 2))
    proposal = apply(delta, store, root)
    assert proposal.reasons == ["기준 커밋에 data/policies/regulations/JP/jp-unknown.json가 없다"]


def test_a_delta_from_another_base_commit_is_escalated(repo, store):
    root, base = repo
    delta = update(store, "f" * 40, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    proposal = apply(delta, store, root, commit=base)
    assert proposal.status == "ESCALATED"
    assert proposal.reasons == [
        f"delta의 기준 커밋({'f' * 40})이 실행의 기준 커밋({base})과 다르다"
    ]


# 허용 경로 밖은 거절 ------------------------------------------------------------------
@pytest.mark.parametrize(
    "change",
    [
        ("/ruleType", "quantity_limit", "prohibited"),
        ("/direction", "IMPORT", "EXPORT"),
        ("/target", {"type": "INGREDIENTS", "ingredients": ["zolpidem"]}, {"type": "ALL"}),
        ("/target/type", "INGREDIENTS", "ALL"),
    ],
    ids=lambda c: c[0],
)
def test_change_outside_the_data_paths_is_rejected(repo, store, change):
    root, base = repo
    delta = update(store, base, "jp-psychotropic-zolpidem", change)
    proposal = apply(delta, store, root)
    assert proposal.status == "ESCALATED"
    assert proposal.reasons[0].startswith(f"DATA 허용 경로 밖을 바꾼다: {change[0]} ")
    assert proposal.files == {}


def test_data_paths_do_not_include_rule_type_or_direction():
    assert not {"/ruleType", "/direction", "/target"} & set(DATA_POINTERS)


def test_overlapping_changes_are_escalated(repo, store):
    root, base = repo
    delta = update(
        store,
        base,
        "jp-cannabinoid-review",
        ("/target/ingredients", ["dronabinol", "nabiximols"], ["dronabinol"]),
        ("/target/ingredients/1", "nabiximols", "x"),
    )
    proposal = apply(delta, store, root)
    assert proposal.reasons == ["변경 경로가 겹친다: /target/ingredients, /target/ingredients/1"]


def test_new_key_is_written_only_when_before_is_null_and_the_parent_exists(repo, store):
    root, base = repo
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/note", None, "x"))
    proposal = apply(delta, store, root)
    assert json.loads(proposal.files[ZOLPIDEM])["parameters"]["note"] == "x"
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/a/b", None, "x"))
    proposal = apply(delta, store, root)
    assert proposal.status == "ESCALATED"


# 승인 가능이 아니면 적용하지 않는다 -----------------------------------------------------
@pytest.mark.parametrize(
    ("fields", "blocker"),
    [
        ({"unresolvedQuestions": ["단위를 확인한다"]}, "미해결 질문 1개"),
        ({"hypothetical": True}, "만든 규칙(가상)으로 된 변경"),
    ],
)
def test_non_approvable_delta_is_not_applied(repo, store, fields, blocker):
    root, base = repo
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    proposal = apply({**delta, **fields}, store, root)
    assert proposal.status == "ESCALATED" and blocker in proposal.reasons
    assert proposal.files == {}


def test_contract_fixture_is_not_applied(repo, store):
    root, base = repo
    delta = load(FIXTURES / "valid" / "update-parameter.json")
    proposal = apply(delta, store, root, commit=base)
    assert proposal.status == "ESCALATED" and proposal.files == {}


# capability 불일치 ---------------------------------------------------------------------------


@pytest.fixture
def repo_with_capabilities(repo):
    root, _ = repo
    target = root / "contracts" / "capabilities"
    target.mkdir(parents=True)
    shutil.copy(REPO / "contracts" / "capabilities" / "rule-types.json", target)
    git(root, "add", ".")
    git(root, "commit", "-q", "-m", "capabilities")
    return root, git(root, "rev-parse", "HEAD")


@pytest.mark.parametrize(
    ("path", "change", "error"),
    [
        (
            ZOLPIDEM,
            ("/parameters/onExceed", "APPROVAL_REQUIRED", "MAYBE"),
            "parameters/onExceed가 quantity_limit 형식과 맞지 않는다",
        ),
        (
            PRESCRIPTION_DAYS,
            ("/parameters/maxDays", 30, 14.5),
            "parameters/maxDays가 days_supply_limit 형식과 맞지 않는다",
        ),
        (
            ZOLPIDEM,
            ("/parameters/note", None, "x"),
            "parameters가 quantity_limit 형식과 맞지 않는다",
        ),
    ],
    ids=["onExceed", "maxDays", "extra-key"],
)
def test_parameters_that_do_not_fit_the_rule_type_fail_the_capability_check(
    repo_with_capabilities, store, path, change, error
):
    root, base = repo_with_capabilities
    rule_id = path.rsplit("/", 1)[-1].removesuffix(".json")
    proposal = apply(update(store, base, rule_id, change), store, root)
    assert proposal.status == "FAILED"
    assert proposal.reasons[0].startswith(f"{path}: {error}")


def test_parameters_that_fit_the_rule_type_become_an_unverified_proposal(
    repo_with_capabilities, store
):
    root, base = repo_with_capabilities
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    proposal = apply(delta, store, root)
    assert proposal.status == "UNVALIDATED"


# 성분군 파일 변경(#326) ----------------------------------------------------------------
NARCOTICS_GROUP = "data/policies/ingredient-groups/jp-narcotics.json"


def group_delta(store, base, op="UPDATE", group="jp-narcotics", **fields) -> dict:
    return approvable(
        store,
        base,
        op=op,
        targetKind="INGREDIENT_GROUP",
        targetGroupId=group,
        beforeGroupRef=None if op == "ADD" else f"data/policies/ingredient-groups/{group}.json",
        **fields,
    )


def members(root, group="jp-narcotics") -> list[str]:
    return regulation(root, f"data/policies/ingredient-groups/{group}.json")["ingredients"]


def member_update(store, base, before, after, group="jp-narcotics") -> dict:
    return group_delta(
        store,
        base,
        group=group,
        proposedChanges=[{"path": "/ingredients", "before": before, "after": after}],
    )


def test_adding_a_member_changes_only_the_group_file(repo_with_capabilities, store):
    """구성원 추가는 성분군 파일만 바꾸고, capability 목록 검사를 하지 않는다."""
    root, base = repo_with_capabilities
    before = members(root)
    delta = member_update(store, base, before, [*before, "testamine"])
    proposal = apply(delta, store, root)
    assert proposal.status == "UNVALIDATED", proposal.reasons
    assert sorted(proposal.files) == [NARCOTICS_GROUP]
    assert json.loads(proposal.files[NARCOTICS_GROUP]) == {"ingredients": [*before, "testamine"]}
    applies(root, proposal)


def test_removing_and_renaming_members_are_applied(repo, store):
    root, base = repo
    before = members(root)
    proposal = apply(member_update(store, base, before, before[1:]), store, root)
    assert json.loads(proposal.files[NARCOTICS_GROUP])["ingredients"] == before[1:]

    rename = group_delta(
        store,
        base,
        proposedChanges=[{"path": "/ingredients/0", "before": before[0], "after": "renamed"}],
    )
    proposal = apply(rename, store, root)
    assert json.loads(proposal.files[NARCOTICS_GROUP])["ingredients"] == ["renamed", *before[1:]]


def test_stale_member_list_is_escalated(repo, store):
    """기준 커밋의 구성원 목록이 before와 다르면(다른 변경이 먼저 들어감) 적용하지 않는다."""
    root, base = repo
    stale = members(root)[:-1]
    delta = member_update(store, base, stale, [*stale, "testamine"])
    proposal = apply(delta, store, root)
    assert proposal.status == "ESCALATED"
    assert proposal.reasons[0].startswith("before가 기준 커밋의 값과 다르다(낡은 delta)")


def test_duplicate_member_is_escalated(repo, store):
    root, base = repo
    before = members(root)
    delta = member_update(store, base, before, [*before, before[0]])
    proposal = apply(delta, store, root)
    assert proposal.status == "ESCALATED"
    assert proposal.reasons == [f"성분군에 같은 구성원이 두 번 있다: {before[0]}"]


@pytest.mark.parametrize(
    ("op", "group", "reason"),
    [
        (
            "ADD",
            "jp-narcotics",
            "기준 커밋에 data/policies/ingredient-groups/jp-narcotics.json가 이미 있다",
        ),
        ("REMOVE", "jp-narcotics", "대체 성분군 jp-unknown-group가 기준 커밋에 없다"),
        (
            "UPDATE",
            "jp-unknown-group",
            "기준 커밋에 data/policies/ingredient-groups/jp-unknown-group.json가 없다",
        ),
    ],
    ids=["add-existing", "remove-replaced-missing", "update-missing"],
)
def test_group_delta_that_cannot_be_applied_is_escalated(repo, store, op, group, reason):
    root, base = repo
    before = members(root)
    if op == "ADD":
        changes = [{"path": "", "before": None, "after": {"ingredients": ["testamine"]}}]
        delta = group_delta(store, base, op=op, group=group, proposedChanges=changes)
    elif op == "REMOVE":
        changes = [{"path": "", "before": {"ingredients": before}, "after": None}]
        removal = {"basis": "REPLACED", "replacedBy": "jp-unknown-group"}
        delta = group_delta(store, base, op=op, removal=removal, proposedChanges=changes)
    else:
        delta = member_update(store, base, before, [*before, "testamine"], group=group)
    proposal = apply(delta, store, root)
    assert proposal.status == "ESCALATED"
    assert proposal.reasons[0].startswith(reason)


def test_new_group_and_repealed_group_are_applied(repo, store):
    root, base = repo
    add = group_delta(
        store,
        base,
        op="ADD",
        group="jp-test-group",
        proposedChanges=[{"path": "", "before": None, "after": {"ingredients": ["testamine"]}}],
    )
    proposal = apply(add, store, root)
    assert proposal.status == "UNVALIDATED"
    assert "new file mode 100644" in proposal.diff

    remove = group_delta(
        store,
        base,
        op="REMOVE",
        removal={"basis": "REPEALED"},
        proposedChanges=[{"path": "", "before": {"ingredients": members(root)}, "after": None}],
    )
    proposal = apply(remove, store, root)
    assert proposal.files == {NARCOTICS_GROUP: None}
