"""Delta v2를 정책 원본의 규정 파일에 적용해 DATA 수정안을 만든다(#288).

정책 원본은 저장소의 data/policies/를 임시 Git 저장소에 복사한 사본에 적용한다(저장소는 읽기만
한다). 원문 스냅샷은 임시 폴더의 점검기 저장소에 만든 가상 원문이고, 바꾸는 값은 시험용이며 실제
규정이 아니다. 실제 저장소 검증 이미지(yakgwa-repo-runner)가 있으면 실제 저장소 사본을 정책 적재
검증과 BE 정책 시험으로도 검증한다.
"""

import copy
import json
import shutil
import subprocess

import pytest
from test_delta_v2 import FIXTURES, LIMITS_URL, POLICIES, load, save

from checker.store import SnapshotStore
from patcher.delta_apply import DATA_POINTERS, apply_delta
from patcher.runner import RepoRunner, ValidationResult
from patcher.target import REPO

ZOLPIDEM = "data/policies/regulations/JP/jp-psychotropic-zolpidem.json"
PSYCHOTROPICS_REVIEW = "data/policies/regulations/JP/jp-psychotropics-review.json"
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


class Recorder:
    """검증 샌드박스 대역: 받은 사본을 남기고 정해진 결과를 돌려준다."""

    def __init__(self, result: ValidationResult | None = None):
        self.result = result or ValidationResult(ok=True, typecheck_ok=True, tests_total=1)
        self.calls: list[tuple[dict[str, bytes], list[str]]] = []

    def validate(self, files, format_paths=()):
        self.calls.append((files, list(format_paths)))
        return self.result, {}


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
            PSYCHOTROPICS_REVIEW,  # 성분군 변경
            ("/target/ingredients", ["pentazocine", "buprenorphine"], ["pentazocine"]),
        ),
        (PRESCRIPTION_DAYS, ("/parameters/maxDays", 30, 14)),  # 분류별 규칙 변경
    ],
    ids=["value", "ingredients", "classification"],
)
def test_existing_value_and_ingredient_changes_become_data_proposals(repo, store, path, change):
    root, base = repo
    rule_id = path.rsplit("/", 1)[-1].removesuffix(".json")
    original = (root / path).read_bytes()
    sandbox = Recorder()

    proposal = apply_delta(
        update(store, base, rule_id, change), store=store, root=root, validator=sandbox
    )

    assert proposal.status == "VALIDATED", proposal.reasons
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
    # 검증 샌드박스는 기준 커밋 사본 전체에 수정안을 덮어쓴 것을 받는다
    ((files, format_paths),) = sandbox.calls
    assert format_paths == [path] and files[path] == proposal.files[path]
    assert sorted(files) == git(root, "ls-files").splitlines()
    applies(root, proposal)
    assert (root / path).read_bytes() == original  # 작업 트리에는 쓰지 않는다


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
    proposal = apply_delta(delta, store=store, root=root, validator=Recorder())
    assert proposal.status == "VALIDATED"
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
    sandbox = Recorder()
    proposal = apply_delta(delta, store=store, root=root, validator=sandbox)
    assert proposal.status == "VALIDATED"
    assert proposal.files == {ZOLPIDEM: None}
    ((files, _),) = sandbox.calls
    assert ZOLPIDEM not in files
    applies(root, proposal)


def test_remove_replaced_by_a_missing_regulation_is_escalated(repo, store):
    root, base = repo
    basis = {"basis": "REPLACED", "replacedBy": "jp-psychotropic-zolpidem-2027"}
    delta = removal(store, base, regulation(root, ZOLPIDEM), basis)
    proposal = apply_delta(delta, store=store, root=root, validator=Recorder())
    assert proposal.status == "ESCALATED"
    assert proposal.reasons == ["대체 규정 jp-psychotropic-zolpidem-2027가 기준 커밋에 없다"]


# 기준 커밋과 다른 before는 사람 확인 필요 ---------------------------------------------
def test_before_that_differs_from_the_base_commit_is_escalated(repo, store):
    root, base = repo
    sandbox = Recorder()
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 250, 150))
    proposal = apply_delta(delta, store=store, root=root, validator=sandbox)
    assert proposal.status == "ESCALATED"
    assert proposal.reasons == [
        "before가 기준 커밋의 값과 다르다(낡은 delta): /parameters/maximum(기준 커밋 300)"
    ]
    assert proposal.files == {} and proposal.diff == "" and sandbox.calls == []


def test_before_is_compared_with_the_base_commit_not_the_latest_file(repo, store):
    root, base = repo
    data = regulation(root, ZOLPIDEM)
    data["parameters"]["maximum"] = 250
    (root / ZOLPIDEM).write_text(json.dumps(data), encoding="utf-8")
    git(root, "commit", "-q", "-am", "later")
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 250, 150))
    assert apply_delta(delta, store=store, root=root, validator=Recorder()).status == "ESCALATED"
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    assert apply_delta(delta, store=store, root=root, validator=Recorder()).status == "VALIDATED"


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
    proposal = apply_delta(delta, store=store, root=root, validator=Recorder())
    assert proposal.status == "ESCALATED"
    assert proposal.reasons[0].startswith(reason)


def test_update_of_a_missing_regulation_is_escalated(repo, store):
    root, base = repo
    delta = update(store, base, "jp-unknown", ("/parameters/maximum", 1, 2))
    proposal = apply_delta(delta, store=store, root=root, validator=Recorder())
    assert proposal.reasons == ["기준 커밋에 data/policies/regulations/JP/jp-unknown.json가 없다"]


def test_unknown_base_commit_is_escalated(repo, store):
    root, _ = repo
    delta = update(store, "f" * 40, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    proposal = apply_delta(delta, store=store, root=root, validator=Recorder())
    assert proposal.status == "ESCALATED"
    assert proposal.reasons == [f"기준 커밋 {'f' * 40}을 찾지 못했다"]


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
    sandbox = Recorder()
    delta = update(store, base, "jp-psychotropic-zolpidem", change)
    proposal = apply_delta(delta, store=store, root=root, validator=sandbox)
    assert proposal.status == "ESCALATED"
    assert proposal.reasons[0].startswith(f"DATA 허용 경로 밖을 바꾼다: {change[0]} ")
    assert proposal.files == {} and sandbox.calls == []


def test_data_paths_do_not_include_rule_type_or_direction():
    assert not {"/ruleType", "/direction", "/target"} & set(DATA_POINTERS)


def test_overlapping_changes_are_escalated(repo, store):
    root, base = repo
    delta = update(
        store,
        base,
        "jp-psychotropics-review",
        ("/target/ingredients", ["pentazocine", "buprenorphine"], ["pentazocine"]),
        ("/target/ingredients/1", "buprenorphine", "x"),
    )
    proposal = apply_delta(delta, store=store, root=root, validator=Recorder())
    assert proposal.reasons == ["변경 경로가 겹친다: /target/ingredients, /target/ingredients/1"]


def test_new_key_is_written_only_when_before_is_null_and_the_parent_exists(repo, store):
    root, base = repo
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/note", None, "x"))
    proposal = apply_delta(delta, store=store, root=root, validator=Recorder())
    assert json.loads(proposal.files[ZOLPIDEM])["parameters"]["note"] == "x"
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/a/b", None, "x"))
    proposal = apply_delta(delta, store=store, root=root, validator=Recorder())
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
    sandbox = Recorder()
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    proposal = apply_delta({**delta, **fields}, store=store, root=root, validator=sandbox)
    assert proposal.status == "ESCALATED" and blocker in proposal.reasons
    assert proposal.files == {} and sandbox.calls == []


def test_contract_fixture_is_not_applied(repo, store):
    root, _ = repo
    delta = load(FIXTURES / "valid" / "update-parameter.json")
    proposal = apply_delta(delta, store=store, root=root, validator=Recorder())
    assert proposal.status == "ESCALATED" and proposal.files == {}


# 검증 실패 ---------------------------------------------------------------------------
def test_proposal_that_fails_the_sandbox_is_a_failed_proposal(repo, store):
    root, base = repo
    failed = ValidationResult(
        ok=False,
        policy_load={
            "ok": False,
            "errors": [
                "regulations/JP/jp-psychotropic-zolpidem.json: parameters가 quantity_limit 형식과 "
                "맞지 않음"
            ],
        },
    )
    # capability 목록은 통과하고 샌드박스(대역)가 실패시키는 변경
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    proposal = apply_delta(delta, store=store, root=root, validator=Recorder(failed))
    assert proposal.status == "FAILED"
    assert any("parameters가 quantity_limit 형식과 맞지 않음" in r for r in proposal.reasons)
    assert proposal.diff  # 검증 실패한 수정안도 변경 보고서에 남긴다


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
def test_parameters_that_do_not_fit_the_rule_type_fail_before_the_sandbox(
    repo_with_capabilities, store, path, change, error
):
    root, base = repo_with_capabilities
    sandbox = Recorder()
    rule_id = path.rsplit("/", 1)[-1].removesuffix(".json")
    proposal = apply_delta(
        update(store, base, rule_id, change), store=store, root=root, validator=sandbox
    )
    assert proposal.status == "FAILED"
    assert proposal.reasons[0].startswith(f"{path}: {error}")
    assert sandbox.calls == [] and proposal.validation is None


def test_parameters_that_fit_the_rule_type_go_to_the_sandbox(repo_with_capabilities, store):
    root, base = repo_with_capabilities
    sandbox = Recorder()
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    proposal = apply_delta(delta, store=store, root=root, validator=sandbox)
    assert proposal.status == "VALIDATED" and len(sandbox.calls) == 1


# 실제 저장소 사본 검증(이미지가 있을 때만) --------------------------------------------------
repo_runner = pytest.mark.skipif(
    RepoRunner().problem() is not None, reason="실제 저장소 검증 이미지 없음"
)


@pytest.fixture(scope="module")
def head():
    return git(REPO, "rev-parse", "HEAD")


@repo_runner
def test_real_proposal_passes_policy_load_and_be_policy_tests(store, head):
    delta = update(
        store,
        head,
        "jp-psychotropics-review",
        ("/target/ingredients", ["pentazocine", "buprenorphine"], ["pentazocine"]),
    )
    proposal = apply_delta(delta, store=store)
    assert proposal.status == "VALIDATED", proposal.reasons
    assert proposal.validation.policy_load["ok"]
    # 검증 샌드박스가 저장소 서식(Prettier)으로 맞춘 파일이 수정안이 된다
    assert b'"ingredients": ["pentazocine"]' in proposal.files[PSYCHOTROPICS_REVIEW]
    assert proposal.diff.count("\n-") == proposal.diff.count("\n+") == 2  # 헤더 한 줄씩과 그 줄


@repo_runner
@pytest.mark.parametrize(
    ("rule_id", "change", "error"),
    [
        (
            "jp-psychotropic-zolpidem",
            ("/target/ingredients", ["zolpidem"], []),
            "regulations/JP/jp-psychotropic-zolpidem.json: target",
        ),
        (
            "jp-narcotics",
            ("/target/ingredientGroup", "jp-narcotics", "jp-unknown-group"),
            "regulations/JP/jp-narcotics.json: 성분군 jp-unknown-group가 없음",
        ),
    ],
    ids=["empty-ingredients", "missing-group"],
)
def test_real_proposal_that_breaks_the_regulation_schema_fails_policy_load(
    store, head, rule_id, change, error
):
    proposal = apply_delta(update(store, head, rule_id, change), store=store)
    assert proposal.status == "FAILED"
    assert any(e.startswith(error) for e in proposal.validation.policy_load["errors"])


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
    """구성원 추가는 성분군 파일만 바꾸고, capability 목록 검사 없이 샌드박스로 검증한다."""
    root, base = repo_with_capabilities
    before = members(root)
    sandbox = Recorder()
    delta = member_update(store, base, before, [*before, "testamine"])
    proposal = apply_delta(delta, store=store, root=root, validator=sandbox)
    assert proposal.status == "VALIDATED", proposal.reasons
    assert sorted(proposal.files) == [NARCOTICS_GROUP]
    assert json.loads(proposal.files[NARCOTICS_GROUP]) == {"ingredients": [*before, "testamine"]}
    ((files, format_paths),) = sandbox.calls
    assert json.loads(files[NARCOTICS_GROUP])["ingredients"][-1] == "testamine"
    assert format_paths == [NARCOTICS_GROUP]
    applies(root, proposal)


def test_removing_and_renaming_members_are_applied(repo, store):
    root, base = repo
    before = members(root)
    proposal = apply_delta(
        member_update(store, base, before, before[1:]), store=store, root=root, validator=Recorder()
    )
    assert json.loads(proposal.files[NARCOTICS_GROUP])["ingredients"] == before[1:]

    rename = group_delta(
        store,
        base,
        proposedChanges=[{"path": "/ingredients/0", "before": before[0], "after": "renamed"}],
    )
    proposal = apply_delta(rename, store=store, root=root, validator=Recorder())
    assert json.loads(proposal.files[NARCOTICS_GROUP])["ingredients"] == ["renamed", *before[1:]]


def test_stale_member_list_is_escalated(repo, store):
    """기준 커밋의 구성원 목록이 before와 다르면(다른 변경이 먼저 들어감) 적용하지 않는다."""
    root, base = repo
    stale = members(root)[:-1]
    delta = member_update(store, base, stale, [*stale, "testamine"])
    proposal = apply_delta(delta, store=store, root=root, validator=Recorder())
    assert proposal.status == "ESCALATED"
    assert proposal.reasons[0].startswith("before가 기준 커밋의 값과 다르다(낡은 delta)")


def test_duplicate_member_is_escalated(repo, store):
    root, base = repo
    before = members(root)
    delta = member_update(store, base, before, [*before, before[0]])
    proposal = apply_delta(delta, store=store, root=root, validator=Recorder())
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
    proposal = apply_delta(delta, store=store, root=root, validator=Recorder())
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
    proposal = apply_delta(add, store=store, root=root, validator=Recorder())
    assert proposal.status == "VALIDATED"
    assert "new file mode 100644" in proposal.diff

    remove = group_delta(
        store,
        base,
        op="REMOVE",
        removal={"basis": "REPEALED"},
        proposedChanges=[{"path": "", "before": {"ingredients": members(root)}, "after": None}],
    )
    sandbox = Recorder()
    proposal = apply_delta(remove, store=store, root=root, validator=sandbox)
    assert proposal.files == {NARCOTICS_GROUP: None}
    # 그 성분군을 쓰는 규정이 남아 있으면 정책 적재 검증이 실패시킨다(여기서는 대역이 통과시킨다)
    assert NARCOTICS_GROUP not in sandbox.calls[0][0]


@repo_runner
def test_real_group_member_change_passes_policy_load_and_be_policy_tests(store, head):
    before = members(REPO)
    proposal = apply_delta(member_update(store, head, before, before[:-1]), store=store)
    assert proposal.status == "VALIDATED", proposal.reasons
    assert proposal.validation.policy_load["ok"]


@repo_runner
def test_real_removal_of_a_group_in_use_fails_policy_load(store, head):
    delta = group_delta(
        store,
        head,
        op="REMOVE",
        removal={"basis": "REPEALED"},
        proposedChanges=[{"path": "", "before": {"ingredients": members(REPO)}, "after": None}],
    )
    proposal = apply_delta(delta, store=store)
    assert proposal.status == "FAILED"
    assert not proposal.validation.policy_load["ok"]
