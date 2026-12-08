"""이전 수정안의 diff를 새 기준 사본에 적용하는 규칙(#190)."""

import pytest

from core.delta_apply import unified_diff
from core.patch_apply import PatchConflict, PatchError, apply_patch, touched_paths

A = "data/policies/regulations/JP/a.json"
B = "data/policies/regulations/JP/b.json"
LINES = "".join(f'  "k{i}": {i},\n' for i in range(12))
BASE = {A: LINES.encode(), B: b'{"x": 1}\n'}


def test_a_diff_applies_to_a_base_where_other_lines_changed():
    patch = unified_diff(BASE, {A: LINES.replace("k6", "kk6").encode()})
    moved = {**BASE, A: ('  "head": 0,\n' + LINES).encode()}  # 앞에 줄이 늘어 줄 번호가 달라졌다
    assert apply_patch(moved, patch) == {A: moved[A].replace(b"k6", b"kk6")}


def test_new_and_deleted_files_are_applied_and_unchanged_results_are_left_out():
    patch = unified_diff(BASE, {B: None, "data/policies/c.json": b"{}\n"})
    assert apply_patch(BASE, patch) == {B: None, "data/policies/c.json": b"{}\n"}


def test_a_conflict_names_the_conflicting_files_only():
    patch = unified_diff(BASE, {A: LINES.replace("k2", "kk2").encode(), B: b'{"x": 2}\n'})
    other = {**BASE, A: LINES.replace("k2", "k-other").encode()}
    with pytest.raises(PatchConflict) as caught:
        apply_patch(other, patch)
    assert caught.value.files == [A]


@pytest.mark.parametrize(
    "patch",
    [
        "",
        "diff --git a/be/src/x.ts b/be/src/x.ts\n",
        f"diff --git a/{A} b/{A.replace('a.json', '../../../x.json')}\n",
        "diff --git a/data/policies/../../x b/data/policies/../../x\n",
        f"diff --git a/{A} b/{B}\n",
        f'diff --git a/{A} b/{A}\ndiff --git "a/x y" "b/x y"\n',
    ],
)
def test_diffs_outside_policy_data_or_renames_are_not_revalidated(patch):
    with pytest.raises(PatchError):
        touched_paths(patch)
