import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { describe, expect, test } from "vitest";
import {
  regulationDeltaV3,
  type RegulationDeltaV3,
} from "../src/dto/regulation-delta-v3.dto.js";
import {
  toCurrentPolicySnapshot,
  type CurrentPolicySnapshot,
} from "../src/entity/current-policy.js";
import {
  applyPolicyDelta,
  assessCurrentPolicy,
} from "../src/loaders/current-policy-delta.js";
import { createTestApp, testInternalToken } from "./support/test-app.js";

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(
      resolve(
        import.meta.dirname,
        `../../contracts/regulation/fixtures/delta-v3/valid/${name}.json`
      ),
      "utf8"
    )
  );

// fixture들의 변경 전 값을 가진 가상 현재 정책
const regulation = fixture("remove-repealed").proposedChanges[0].before;
const policy = toCurrentPolicySnapshot({
  reviewedOn: "2026-01-01",
  countries: [
    {
      countryCode: "JP",
      coverage: {},
      classifications: null,
      ingredientLinks: null,
    },
  ],
  groups: [{ name: "test-group", ingredients: ["Testium"] }],
  regulations: [regulation],
  sources: [{ id: "test-source", authority: "a", url: "https://a.test" }],
  medications: [
    {
      medicationId: "m1",
      data: {
        medicationDataVersion: "v1",
        productName: "가상",
        medicationClass: "OTC",
        destinationClasses: null,
        ingredients: [
          {
            ingredientId: "Testium",
            whoInn: "Testium",
            amount: "1",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
          },
        ],
      },
    },
  ],
});

const delta = (
  name: string,
  change: (value: any) => void = () => {} // eslint-disable-line @typescript-eslint/no-explicit-any
): RegulationDeltaV3 => {
  const value = { ...fixture(name), baseStateHash: policy.stateHash };
  change(value);
  return regulationDeltaV3.parse(value);
};

const errors = (
  value: RegulationDeltaV3,
  on: CurrentPolicySnapshot = policy
) => {
  const result = applyPolicyDelta(on, value);
  return result.ok ? [] : result.errors;
};

describe("현재 정책 사본에 Delta 3.0.0 적용", () => {
  test("UPDATE를 적용하고 원본은 바꾸지 않는다", () => {
    const result = applyPolicyDelta(policy, delta("update-parameter"));
    expect(result).toMatchObject({
      ok: true,
      policy: { regulations: [{ parameters: { maximum: 20 } }] },
    });
    expect(policy.regulations[0]!.parameters).toMatchObject({ maximum: 30 });
  });

  test("REMOVE하면 판정 엔진의 결과가 달라진다", () => {
    const result = applyPolicyDelta(policy, delta("remove-repealed"));
    if (!result.ok) throw new Error(result.errors.join());
    expect(assessCurrentPolicy(policy, "JP")[0]!.rules).toHaveProperty(
      "jp-test-limit"
    );
    expect(assessCurrentPolicy(result.policy, "JP")[0]!.rules).toEqual({});
  });

  test.each([
    [
      "상태 해시",
      "상태 해시",
      delta("update-parameter", (v) => (v.baseStateHash = "0".repeat(64))),
    ],
    [
      "변경 전 값",
      "변경 전 값",
      delta("update-parameter", (v) => (v.proposedChanges[0].before = 31)),
    ],
    [
      "삭제할 규정의 이전 값",
      "변경 전 값",
      delta("remove-repealed", (v) => {
        v.proposedChanges[0].before.parameters.maximum = 31;
      }),
    ],
    [
      "근거의 원문 해시",
      "근거",
      delta("update-parameter", (v) => {
        v.proposedChanges = [
          {
            path: "/evidence",
            before: regulation.evidence,
            after: [
              { ...regulation.evidence[0], sourceSha256: "b".repeat(64) },
            ],
          },
        ];
      }),
    ],
    [
      "엔진이 모르는 파라미터",
      "지원하지 않는",
      delta("update-parameter", (v) => {
        v.proposedChanges[0] = {
          path: "/parameters/unknown",
          before: null,
          after: 1,
        };
      }),
    ],
    [
      "원형 객체 경로",
      "없는 위치",
      delta("update-parameter", (v) => {
        v.proposedChanges[0].path = "/parameters/__proto__/polluted";
        v.proposedChanges[0].before = null;
      }),
    ],
    [
      "이미 있는 ID의 ADD",
      "이미 있는 ID",
      delta("add-regulation", (v) => (v.targetId = "jp-test-limit")),
    ],
    [
      "ADD의 targetId와 다른 규정 ID",
      "targetId",
      delta("add-regulation", (v) => (v.targetId = "other-id")),
    ],
    [
      "인용문 없는 새 근거",
      "근거",
      delta("add-regulation", (v) => {
        delete v.proposedChanges[0].after.evidence[0].quote;
      }),
    ],
    [
      "대상과 무관한 출처의 근거",
      "출처",
      delta("update-parameter", (v) => (v.evidence[0].sourceId = "other")),
    ],
    [
      "없는 관할의 성분군 변경",
      "관할",
      delta("group-update", (v) => (v.jurisdiction = "ZZ")),
    ],
  ])("%s이(가) 어긋나면 거절한다", (_, message, value) => {
    expect(errors(value).join()).toContain(message);
  });

  test("새 ID의 ADD와 성분군 구성원 변경을 적용한다", () => {
    expect(errors(delta("add-regulation"))).toEqual([]);
    expect(errors(delta("group-update"))).toEqual([]);
  });
});

describe("GET /internal/current-policy", () => {
  const app = createTestApp({ currentPolicy: { load: async () => policy } });

  test("내부 토큰이 있어야 현재 정책과 상태 해시를 준다", async () => {
    await request(app).get("/internal/current-policy").expect(401);
    const response = await request(app)
      .get("/internal/current-policy")
      .set("x-internal-token", testInternalToken)
      .expect(200);
    expect(response.body.stateHash).toBe(policy.stateHash);
  });

  test("적재 전이면 503이다", async () => {
    await request(createTestApp())
      .get("/internal/current-policy")
      .set("x-internal-token", testInternalToken)
      .expect(503);
  });
});
