import { describe, expect, test } from "vitest";
import { createCurrentPolicyRepository } from "../src/repositories/current-policy.js";
import { withTestPrisma } from "./support/mysql.js";

const rollback = new Error("rollback");

describe.skipIf(!process.env.TEST_DATABASE_URL)("현재 정책 조회", () => {
  test("성분군을 풀고 근거 원문 해시를 붙이며, 확인 시각·검토일은 해시를 바꾸지 않는다", async () => {
    await withTestPrisma(async (prisma) => {
      // 공용 시험 DB의 현재 정책을 건드린 채 남기지 않도록 끝에서 되돌린다.
      await prisma
        .$transaction(async (db) => {
          await db.currentRegulation.deleteMany();
          await db.currentIngredientGroup.deleteMany();
          await db.currentMedication.deleteMany();
          await db.currentCountryPolicy.deleteMany();
          await db.currentPolicyState.deleteMany();
          const repository = createCurrentPolicyRepository({
            $transaction: (run: (client: typeof db) => unknown) => run(db),
          } as unknown as typeof prisma);
          expect(await repository.load()).toBeNull();

          await db.sourceDocument.create({
            data: {
              id: "current-policy-test",
              authority: "a",
              url: "https://example.invalid",
            },
          });
          const snapshot = await db.sourceSnapshot.create({
            data: {
              sourceDocumentId: "current-policy-test",
              capturedAt: new Date("2026-01-01"),
              sourceLocation: "l",
              sourceSha256: "a".repeat(64),
            },
          });
          await db.currentPolicyState.create({
            data: { id: 1, reviewedOn: new Date("2026-01-01") },
          });
          await db.currentCountryPolicy.create({
            data: { countryCode: "JP", coverageJson: { CUSTOMS: "REVIEWED" } },
          });
          await db.currentIngredientGroup.create({
            data: { name: "g", ingredientsJson: ["b", "a"] },
          });
          await db.currentRegulation.create({
            data: {
              regulationId: "r",
              countryCode: "JP",
              direction: "IMPORT",
              targetType: "INGREDIENTS",
              ingredientGroupName: "g",
              targetIngredientsJson: [],
              ruleType: "prohibited",
              parameters: {},
              evidenceJson: [
                {
                  sourceId: "current-policy-test",
                  sourceSnapshotId: snapshot.id,
                  locator: "p1",
                },
              ],
            },
          });

          const first = (await repository.load())!;
          expect(first.regulations[0]).toMatchObject({
            targetIngredientIds: ["a", "b"],
            evidence: [{ sourceSha256: "a".repeat(64) }],
          });
          expect(first.countries[0]!.classifications).toBeNull();

          await db.sourceSnapshot.update({
            where: { id: snapshot.id },
            data: { capturedAt: new Date("2027-01-01") },
          });
          await db.currentPolicyState.update({
            where: { id: 1 },
            data: { reviewedOn: new Date("2027-01-01") },
          });
          expect((await repository.load())!.stateHash).toBe(first.stateHash);
          throw rollback;
        })
        .catch((error) => {
          if (error !== rollback) throw error;
        });
    });
  });
});
