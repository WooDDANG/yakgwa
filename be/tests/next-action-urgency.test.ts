import { expect, test } from "vitest";
import {
  requiredProcedureTypes,
  requiredProcedureUrgency,
} from "../src/entity/assessment-result.js";
import { representativeNextAction } from "../src/policies/assessment.js";

/** 같은 상태의 기준이 여럿일 때 대표 다음 행동은 필요 절차의 긴급도 순으로 고른다(#451). */
const rule = (
  nextAction: string,
  requiredProcedure?: (typeof requiredProcedureUrgency)[number]
) => ({ status: "APPROVAL_REQUIRED" as const, nextAction, requiredProcedure });

test("필요 절차의 긴급도는 허가 > 수입확인증 > 의사 증명서 순이다", () => {
  expect(requiredProcedureUrgency).toEqual([
    "NARCOTICS_IMPORT_PERMIT",
    "STIMULANT_RAW_MATERIALS_IMPORT_PERMIT",
    "IMPORT_CONFIRMATION",
    "DOCTOR_CERTIFICATE",
  ]);
});

test("긴급도 목록은 모든 필요 절차 유형을 한 번씩 담는다", () => {
  expect([...requiredProcedureUrgency].sort()).toEqual(
    [...requiredProcedureTypes].sort()
  );
});

test("마약 허가가 각성제 원료 허가보다 먼저다", () => {
  expect(
    representativeNextAction("APPROVAL_REQUIRED", [
      rule("각성제 허가", "STIMULANT_RAW_MATERIALS_IMPORT_PERMIT"),
      rule("마약 허가", "NARCOTICS_IMPORT_PERMIT"),
    ])
  ).toBe("마약 허가");
});

test("가장 긴급한 필요 절차를 가진 기준이 앞선 기준보다 먼저 대표가 된다", () => {
  expect(
    representativeNextAction("APPROVAL_REQUIRED", [
      rule("의사 증명서", "DOCTOR_CERTIFICATE"),
      rule("수입확인증", "IMPORT_CONFIRMATION"),
      rule("마약 허가", "NARCOTICS_IMPORT_PERMIT"),
    ])
  ).toBe("마약 허가");
  expect(
    representativeNextAction("APPROVAL_REQUIRED", [
      rule("의사 증명서", "DOCTOR_CERTIFICATE"),
      rule("수입확인증", "IMPORT_CONFIRMATION"),
    ])
  ).toBe("수입확인증");
});

test("필요 절차가 없는 기준은 절차가 있는 기준보다 뒤이고, 긴급도가 같으면 앞선 기준이다", () => {
  expect(
    representativeNextAction("APPROVAL_REQUIRED", [
      rule("절차 없음"),
      rule("의사 증명서", "DOCTOR_CERTIFICATE"),
    ])
  ).toBe("의사 증명서");
  expect(
    representativeNextAction("APPROVAL_REQUIRED", [
      rule("첫째", "IMPORT_CONFIRMATION"),
      rule("둘째", "IMPORT_CONFIRMATION"),
    ])
  ).toBe("첫째");
});
