"""요청 입력 해석(#62). 실행 프로세스·HTTP 없이 api.planning만으로 확인한다."""

import pytest

from api.planning import InputError, plan_request, request_target

CHECK = {"kind": "check_result", "check_result": {"report_id": "r1"}}


def test_대상이_없으면_입력_종류로_정한다():
    assert request_target({"input": {"kind": "scenario"}}) == ("demo", "demo")
    assert request_target({"input": {"kind": "deltas_v2"}}) == ("demo", "backend")


def test_시나리오_입력을_푼다():
    plan = plan_request({"input": {"kind": "scenario", "scenario_id": "S1"}})
    assert plan.target == "demo" and plan.demo.goal.startswith("S1")


def test_없는_시나리오는_거절한다():
    with pytest.raises(InputError, match="시험 시나리오가 없다"):
        plan_request({"input": {"kind": "scenario", "scenario_id": "nope"}})


def test_운영_요청은_데모_대상과_시나리오를_거절한다():
    with pytest.raises(InputError, match="실제 BE 대상"):
        plan_request({"purpose": "operation", "target": "demo", "input": CHECK})
    with pytest.raises(InputError, match="시험 시나리오"):
        plan_request(
            {
                "purpose": "operation",
                "target": "backend",
                "input": {"kind": "scenario", "scenario_id": "S1"},
            }
        )


def test_Delta_v2_ID가_겹치면_거절한다():
    deltas = [{"id": "a"}, {"id": "a"}]
    with pytest.raises(InputError, match="겹친다"):
        plan_request({"input": {"kind": "deltas_v2", "deltas": deltas}})


def test_점검_결과는_실제_BE_대상_계획이_된다():
    plan = plan_request({"input": CHECK})
    assert (plan.target, plan.check_result, plan.goal) == (
        "backend",
        CHECK["check_result"],
        "점검 결과 r1",
    )


def test_점검_결과를_데모_대상에서_실행하지_않는다():
    with pytest.raises(InputError, match="실제 BE 대상"):
        plan_request({"purpose": "demo", "target": "demo", "input": CHECK})
