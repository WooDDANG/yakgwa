import { demoFixture, seedDemoFixture } from "../src/loaders/demo-fixture.js";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { expect, test } from "vitest";
import { readConfig } from "../src/config/env.js";
import { composeApp } from "../src/loaders/compose-app.js";
import { createAssessmentHistoryRepository } from "../src/repositories/assessment-history.js";
import { createDebugRepository } from "../src/repositories/debug.js";
import { createAssessmentHistory } from "../src/services/assessment-history.js";
import {
  historyDetail,
  historySnapshot,
} from "../src/dto/assessment-history.dto.js";
import { withTestPrisma } from "./support/mysql.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const debugUrl = process.env.TEST_DEBUG_DATABASE_URL;

test.skipIf(!databaseUrl)(
  "MySQL에 가상 정책 버전을 재적재하고 같은 버전으로 검색과 판정을 제공한다",
  async () => {
    const key = randomUUID();
    const { hash, policyCommitSha, itemCode, productName, prescription, url } =
      demoFixture(key);
    const config = readConfig({
      DATABASE_URL: databaseUrl,
      DEBUG_DATABASE_URL: debugUrl,
      SERVICE_ENVIRONMENT: key,
      POLICY_COMMIT_SHA: policyCommitSha,
      AI_SERVICE_URL: "http://127.0.0.1:8000",
      AI_INTERNAL_TOKEN: "test-token",
      ASSESSMENT_SESSION_SECRET: "integration-session-secret".repeat(2),
    });
    await withTestPrisma(async (prisma) => {
      try {
        const release = await seedDemoFixture(prisma, key);
        expect((await seedDemoFixture(prisma, key)).id).toBe(release.id);
        const { app, close } = composeApp(config);
        try {
          await request(app)
            .get("/api/countries")
            .expect(200, {
              origin: { code: "KR", code3: "KOR", name: "대한민국" },
              destinations: [{ code: "JP", code3: "JPN", name: "일본" }],
            });
          const search = await request(app)
            .get("/api/medications")
            .query({ q: productName })
            .expect(200);
          expect(search.body.medications).toHaveLength(1);
          expect(search.body.medications[0]).toMatchObject({
            productName,
            manufacturer: null,
            dosageForm: "정제",
            imageUrl: null,
            category: null,
            strengths: [
              {
                whoInn: key,
                amount: "30",
                amountUnit: "mg",
                basisQuantity: "1",
                basisUnit: "tablet",
              },
            ],
          });
          const [{ medicationId }] = search.body.medications;
          const uppercaseId = medicationId.toUpperCase();
          const uppercaseAssessment = await request(app)
            .post("/api/assessments")
            .send({
              destination: "JP",
              medications: [
                { medicationId: uppercaseId, quantity: 1, unit: "tablet" },
              ],
            })
            .expect(200);
          expect(uppercaseAssessment.body.medications[0].medicationId).toBe(
            uppercaseId
          );
          const detail = await request(app)
            .get(`/api/medications/${medicationId}`)
            .expect(200);
          expect(detail.body).toMatchObject({
            medicationId,
            countrySummaries: {
              restricted: [{ countryCode: "JP", status: "PROHIBITED" }],
            },
          });
          expect(
            detail.body.recentUpdates
              .map(({ summary }: { summary: string }) => summary)
              .sort()
          ).toEqual([
            "60일분 초과 시 사전 승인·서류 필요",
            "적용 기준에 따라 반입이 금지됩니다.",
          ]);
          const expectedVersion =
            await prisma.releaseMedication.findUniqueOrThrow({
              where: {
                policyReleaseId_medicationId: {
                  policyReleaseId: release.id,
                  medicationId,
                },
              },
              select: { medicationVersionId: true },
            });
          const owner = request.agent(app);
          const result = await owner
            .post("/api/assessments")
            .send({
              destination: "JP",
              medications: [{ medicationId, quantity: 6, unit: "tablet" }],
            })
            .expect(200);
          if (debugUrl) {
            const debug = createDebugRepository(debugUrl);
            try {
              const { traceId } =
                await prisma.assessmentHistory.findUniqueOrThrow({
                  where: { id: result.body.historyId },
                  select: { traceId: true },
                });
              await expect
                .poll(() => debug.find(traceId))
                .toMatchObject({
                  traceId,
                  policyReleaseId: release.id,
                  events: [{ stage: "decision" }],
                });
            } finally {
              await debug.close();
            }
          }
          expect(result.body).toMatchObject({
            policyVersion: release.id,
            policyCommitSha,
            reviewedOn: "2026-12-04",
            medications: [
              {
                medicationId,
                status: "PROHIBITED",
                // 금지 기준과 일반의약품 며칠분 기준이 함께 적용된다(정렬 순서는 버전 ID 순).
                rules: expect.arrayContaining([
                  expect.objectContaining({
                    type: "prohibited",
                    evidence: [
                      expect.objectContaining({ url, locator: "제1조" }),
                    ],
                  }),
                ]),
              },
            ],
            ingredientTotals: [{ whoInn: key, amount: "180", unit: "mg" }],
          });
          expect(result.body.disclaimer).toBeTruthy();
          expect(result.body.medicationDataVersion).toBe(
            expectedVersion.medicationVersionId
          );
          // 일반의약품 며칠분 기준은 적재된 허가 1일 최대 복용량(3 tablet)으로 계산한다.
          expect(
            result.body.medications[0].rules.find(
              ({ type }: { type: string }) => type === "days_supply_limit"
            )
          ).toMatchObject({
            status: "NO_RESTRICTION_FOUND",
            reason: "반입 수량은 2일분으로 기준 60일분 이내입니다.",
          });
          expect(result.body.questions).toEqual([]);

          // 가상 전문의약품은 본인 1일 복용량을 묻고, 답하면 며칠분으로 판정한다.
          const prescriptionSearch = await request(app)
            .get("/api/medications")
            .query({ q: prescription.productName })
            .expect(200);
          const [{ medicationId: prescriptionId }] =
            prescriptionSearch.body.medications;
          const prescriptionInput = {
            destination: "JP",
            medications: [
              { medicationId: prescriptionId, quantity: 60, unit: "tablet" },
            ],
          };
          const asked = await request(app)
            .post("/api/assessments")
            .send(prescriptionInput)
            .expect(200);
          expect(asked.body.questions).toMatchObject([
            {
              questionId: `medication.dailyDose:${prescriptionId}`,
              fieldId: "medication.dailyDose",
              kind: "quantity",
              state: "AWAITING_ANSWER",
              unit: "tablet",
              constraints: { unit: "tablet" },
            },
          ]);
          expect(asked.body.medications[0].status).toBe("UNKNOWN");
          const answered = await request(app)
            .post("/api/assessments")
            .send({
              ...prescriptionInput,
              // 예전 질문 ID로 저장된 조회 기록을 재조회해도 같은 답으로 쓴다(#280).
              answers: [
                {
                  questionId: `TRAVELER_DAILY_DOSE:${prescriptionId}`,
                  value: { amount: 1 },
                },
              ],
            })
            .expect(200);
          expect(answered.body.questions).toMatchObject([
            { state: "ANSWERED" },
          ]);
          // 판정 세션을 이어 가면 세션이 발급한 질문의 답으로 같은 판정을 내고 같은 세션을 돌려준다(ADR-0010).
          const continued = await request(app)
            .post("/api/assessments")
            .send({
              ...prescriptionInput,
              sessionId: asked.body.sessionId,
              answers: [
                {
                  questionId: `TRAVELER_DAILY_DOSE:${prescriptionId}`,
                  value: { amount: 1 },
                },
              ],
            })
            .expect(200);
          expect(continued.body).toMatchObject({
            sessionId: asked.body.sessionId,
            policyVersion: asked.body.policyVersion,
            medications: [{ status: "APPROVAL_REQUIRED" }],
          });
          await request(app)
            .post("/api/assessments")
            .send({ ...prescriptionInput, sessionId: randomUUID() })
            .expect(409, { code: "JUDGEMENT_SESSION_EXPIRED" });
          expect(answered.body.medications[0]).toMatchObject({
            status: "APPROVAL_REQUIRED",
            rules: [
              { reason: "반입 수량은 60일분으로 기준 30일분을 넘습니다." },
            ],
          });

          const historyPath = "/api/assessments/history";
          const historyId = result.body.historyId;
          expect(historyId).toMatch(/^[a-f0-9-]{36}$/);
          const list = await owner
            .get(historyPath)
            .query({ limit: 2 })
            .expect(200);
          expect(list.body).toMatchObject({
            histories: [{ historyId, destination: "JP", medicationCount: 1 }],
            nextCursor: null,
          });
          // 상세는 당시 판정 스냅샷과 함께, 재조회에 쓸 당시 요청 입력을 돌려준다.
          // 판정 세션 ID는 판정 응답에만 있고 조회 기록에는 저장하지 않는다(ADR-0010).
          const { sessionId: judgementSessionId, ...savedSnapshot } =
            result.body;
          expect(judgementSessionId).toMatch(/^[a-f0-9-]{36}$/);
          const savedDetail = {
            ...savedSnapshot,
            input: {
              medications: [{ medicationId, quantity: 6, unit: "tablet" }],
            },
          };
          await owner
            .get(`${historyPath}/${historyId}`)
            .expect(200, savedDetail);
          // 표시 문구가 바뀌어도 이미 저장된 조회 기록은 저장 당시 문구를 그대로 돌려준다.
          // 기준별 다음 행동(rules[].nextAction)이 생기기 전에 저장된 기록에는 그 필드가 없다.
          const legacyLabel = "이전 표시 문구";
          // Input Registry 이전(#280)에 저장된 기록의 추가 질문은 예전 질문 종류 그대로다.
          const legacyResult = {
            ...result.body,
            questions: [
              {
                questionId: `TRAVELER_DAILY_DOSE:${medicationId}`,
                kind: "TRAVELER_DAILY_DOSE",
                medicationId,
                ruleIds: ["legacy-days-supply"],
                unit: "tablet",
                state: "ANSWERED",
                prompt: "하루에 몇 tablet씩 복용하나요?",
              },
            ],
            medications: result.body.medications.map(
              (medication: { rules: object[] }) => ({
                ...medication,
                displayLabel: legacyLabel,
                rules: medication.rules.map((rule) => {
                  const legacy: Record<string, unknown> = { ...rule };
                  delete legacy.nextAction;
                  return legacy;
                }),
              })
            ),
          };
          await prisma.assessmentHistory.update({
            where: { id: historyId },
            data: { result: legacyResult },
          });
          const legacyDetail = await owner
            .get(`${historyPath}/${historyId}`)
            .expect(200, { ...savedDetail, ...legacyResult });
          expect(historyDetail.safeParse(legacyDetail.body).success).toBe(true);
          expect(historySnapshot.safeParse(legacyDetail.body).success).toBe(
            false
          );
          expect(
            (await owner.get(historyPath).expect(200)).body.histories[0].items
          ).toMatchObject([{ displayLabel: legacyLabel }]);
          // 형식이 깨진 판정 스냅샷은 목록에서 건너뛰고 상세는 없는 기록으로 다룬다.
          await prisma.assessmentHistory.update({
            where: { id: historyId },
            data: { result: { ...result.body, medications: "깨진 형식" } },
          });
          await owner
            .get(`${historyPath}/${historyId}`)
            .expect(404, { code: "HISTORY_NOT_FOUND" });
          expect((await owner.get(historyPath).expect(200)).body).toEqual({
            histories: [],
            nextCursor: null,
          });
          // 형식이 깨진 당시 요청 입력은 재조회 입력으로 쓰이지 않도록 상세를 보여 주지 않는다.
          await prisma.assessmentHistory.update({
            where: { id: historyId },
            data: {
              result: savedSnapshot,
              input: { destination: "JP", medications: "깨진 형식" },
            },
          });
          await owner
            .get(`${historyPath}/${historyId}`)
            .expect(404, { code: "HISTORY_NOT_FOUND" });
          // 구조는 맞아도 판정 요청 제약(수량은 양의 정수)을 어기면 재조회 입력으로 쓰지 않는다.
          await prisma.assessmentHistory.update({
            where: { id: historyId },
            data: {
              input: {
                destination: "JP",
                medications: [{ medicationId, quantity: 0, unit: "tablet" }],
              },
            },
          });
          await owner
            .get(`${historyPath}/${historyId}`)
            .expect(404, { code: "HISTORY_NOT_FOUND" });
          await prisma.assessmentHistory.update({
            where: { id: historyId },
            data: {
              result: savedSnapshot,
              input: {
                destination: "JP",
                medications: [{ medicationId, quantity: 6, unit: "tablet" }],
              },
            },
          });
          await owner
            .get(`${historyPath}/${historyId}`)
            .expect(200, savedDetail);
          await request(app)
            .get(`${historyPath}/${historyId}`)
            .expect(404, { code: "HISTORY_NOT_FOUND" });

          const secondId = await prisma.$transaction(async (db) => {
            const catalog = await db.catalogImport.findUniqueOrThrow({
              where: { sourceSha256: hash },
            });
            const medication = await db.medication.create({
              data: { itemCode: `${itemCode}-second` },
            });
            const entry = await db.catalogEntry.create({
              data: {
                catalogImportId: catalog.id,
                medicationId: medication.id,
                itemCode: medication.itemCode,
                productName: `${productName} 추가 품목`,
              },
            });
            const version = await db.medicationVersion.create({
              data: {
                medicationId: medication.id,
                catalogEntryId: entry.id,
                contentSha256: hash,
                productName: entry.productName,
                medicationClass: "OTC",
                imageUrl: "https://example.test/pill.png",
                category: "가상 분류",
                ingredients: {
                  create: {
                    ingredientId: key,
                    amount: 0.015,
                    amountUnit: "g",
                    basisQuantity: 1,
                    basisUnit: "tablet",
                  },
                },
              },
            });
            await db.releaseMedication.create({
              data: {
                policyReleaseId: release.id,
                medicationId: medication.id,
                medicationVersionId: version.id,
              },
            });
            const source = await db.sourceSnapshot.findFirstOrThrow({
              where: { sourceDocumentId: key },
            });
            const threshold = await db.regulationVersion.create({
              data: {
                regulationId: key,
                contentSha256: hash,
                countryCode: "SG",
                direction: "IMPORT",
                effectiveFrom: new Date("2026-12-01"),
                targetType: "INGREDIENTS",
                ruleType: "quantity_limit",
                parameters: {
                  maximum: "80",
                  unit: "mg",
                  onExceed: "APPROVAL_REQUIRED",
                },
                targets: { create: { ingredientId: key } },
                evidence: {
                  create: {
                    sourceSnapshotId: source.id,
                    locator: "가상 상한 기준",
                  },
                },
              },
            });
            await db.releaseRegulation.create({
              data: {
                policyReleaseId: release.id,
                regulationVersionId: threshold.id,
              },
            });
            return medication.id;
          });
          const secondDetail = await request(app)
            .get(`/api/medications/${secondId}`)
            .expect(200);
          expect(secondDetail.body).toMatchObject({
            category: "가상 분류",
            policyVersion: release.id,
            reviewedOn: "2026-12-04",
            // DB의 Decimal(20, 8) 함량은 검색과 같은 규칙으로 정밀도를 유지한 문자열이 된다.
            strengths: [
              {
                whoInn: key,
                amount: "0.015",
                amountUnit: "g",
                basisQuantity: "1",
                basisUnit: "tablet",
              },
            ],
            countrySummaries: {
              noRestrictionOrConditional: [
                {
                  countryCode: "SG",
                  status: "APPROVAL_REQUIRED",
                  summary: "80 mg 초과 시 사전 승인·서류 필요",
                  conditions: [
                    {
                      maximum: "80",
                      unit: "mg",
                      onExceed: "APPROVAL_REQUIRED",
                    },
                  ],
                  evidence: [{ url, checkedOn: "2026-12-04" }],
                },
              ],
            },
          });
          const withSecond = await owner
            .post("/api/assessments")
            .send({
              destination: "JP",
              medications: [
                { medicationId, quantity: 3, unit: "tablet" },
                { medicationId: secondId, quantity: 2, unit: "tablet" },
              ],
            })
            .expect(200);
          expect(withSecond.body).toMatchObject({
            policyVersion: release.id,
            medications: [
              { medicationId, imageUrl: null },
              {
                medicationId: secondId,
                imageUrl: "https://example.test/pill.png",
              },
            ],
            ingredientTotals: [
              {
                whoInn: key,
                amount: "120",
                unit: "mg",
                knownSubtotal: "120",
              },
            ],
          });
          const firstPage = await owner
            .get(historyPath)
            .query({ limit: 1 })
            .expect(200);
          expect(
            firstPage.body.histories.map(
              ({ historyId }: { historyId: string }) => historyId
            )
          ).toEqual([withSecond.body.historyId]);
          const nextPage = await owner
            .get(historyPath)
            .query({
              limit: 1,
              cursor: firstPage.body.nextCursor,
            })
            .expect(200);
          expect(
            nextPage.body.histories.map(
              ({ historyId }: { historyId: string }) => historyId
            )
          ).toEqual([historyId]);
          expect(nextPage.body.nextCursor).toBeNull();
          // 페이지의 마지막 기록이 깨졌으면 그 페이지는 비어도 다음 커서는 그 기록 뒤를 가리킨다.
          await prisma.assessmentHistory.update({
            where: { id: withSecond.body.historyId },
            data: { result: { ...withSecond.body, medications: "깨진 형식" } },
          });
          const brokenPage = await owner
            .get(historyPath)
            .query({ limit: 1 })
            .expect(200);
          expect(brokenPage.body.histories).toEqual([]);
          expect(brokenPage.body.nextCursor).toEqual(expect.any(String));
          const afterBroken = await owner
            .get(historyPath)
            .query({ limit: 1, cursor: brokenPage.body.nextCursor })
            .expect(200);
          expect(
            afterBroken.body.histories.map(
              ({ historyId }: { historyId: string }) => historyId
            )
          ).toEqual([historyId]);
          await prisma.assessmentHistory.update({
            where: { id: withSecond.body.historyId },
            data: { result: withSecond.body },
          });
          await owner.get(historyPath).query({ cursor: "invalid" }).expect(400);

          const { sessionId } =
            await prisma.assessmentHistory.findUniqueOrThrow({
              where: { id: historyId },
              select: { sessionId: true },
            });
          const history = createAssessmentHistory(
            createAssessmentHistoryRepository(prisma)
          );
          await expect(
            history.list(sessionId, 1, { historyId, assessedAt: "어제" })
          ).resolves.toBe("invalid_cursor");
          const first = await history.list(sessionId, 1);
          if (first === "invalid_cursor" || first.nextPosition === null)
            throw new Error("다음 조회 기록 위치가 없습니다.");
          await expect(
            history.list(sessionId, 1, first.nextPosition)
          ).resolves.toMatchObject({
            histories: [{ historyId }],
            nextPosition: null,
          });
          await expect(history.remove(randomUUID(), historyId)).resolves.toBe(
            false
          );

          const restarted = composeApp(config);
          try {
            const cookie = (result.get("Set-Cookie") ?? [])[0].split(";")[0];
            await request(restarted.app)
              .get(`${historyPath}/${historyId}`)
              .set("Cookie", cookie)
              .expect(200, savedDetail);
          } finally {
            await restarted.close();
          }
          await request(app).delete(`${historyPath}/${historyId}`).expect(404, {
            code: "HISTORY_NOT_FOUND",
          });
          await owner.get(`${historyPath}/${historyId}`).expect(200);
          await owner.delete(`${historyPath}/${historyId}`).expect(204, "");
          await owner.get(`${historyPath}/${historyId}`).expect(404);
          await owner.delete(`${historyPath}/${historyId}`).expect(404);
          const partial = await request(app)
            .post("/api/assessments")
            .send({
              destination: "JP",
              medications: [
                { medicationId, quantity: 3, unit: "tablet" },
                { medicationId: secondId },
              ],
            })
            .expect(200);
          expect(partial.body.ingredientTotals).toMatchObject([
            {
              whoInn: key,
              amount: null,
              knownSubtotal: "90",
              unit: "mg",
              contributions: [
                { medicationId, amount: "90", unit: "mg" },
                { medicationId: secondId, amount: null },
              ],
            },
          ]);
          const remaining = await owner.get(historyPath).expect(200);
          expect(
            remaining.body.histories.map(
              ({ historyId }: { historyId: string }) => historyId
            )
          ).toEqual([withSecond.body.historyId]);
        } finally {
          await close();
        }
        const mismatch = composeApp({
          ...config,
          POLICY_COMMIT_SHA: "0".repeat(40),
        });
        try {
          await request(mismatch.app)
            .get("/api/medications")
            .query({ q: productName })
            .expect(503);
          await request(mismatch.app)
            .post("/api/assessments")
            .send({
              destination: "JP",
              medications: [
                { medicationId: randomUUID(), quantity: 6, unit: "tablet" },
              ],
            })
            .expect(503);
        } finally {
          await mismatch.close();
        }
      } finally {
        await prisma.$transaction(async (db) => {
          await db.serviceEnvironment.deleteMany({ where: { id: key } });
          const release = { policyRelease: { policyCommitSha } };
          await db.assessmentHistory.deleteMany({ where: release });
          await db.judgementSession.deleteMany({ where: release });
          await db.releaseRegulation.deleteMany({ where: release });
          await db.releaseMedication.deleteMany({ where: release });
          await db.policyRelease.deleteMany({ where: { policyCommitSha } });
          const regulationId = { startsWith: key };
          const rule = { regulationVersion: { regulationId } };
          await db.regulationEvidence.deleteMany({ where: rule });
          await db.regulationTargetIngredient.deleteMany({ where: rule });
          await db.regulationVersion.deleteMany({ where: { regulationId } });
          await db.countryRegulation.deleteMany({
            where: { id: regulationId },
          });
          await db.sourceSnapshot.deleteMany({
            where: { sourceDocumentId: key },
          });
          await db.sourceDocument.deleteMany({ where: { id: key } });
          const itemCodes = {
            in: [itemCode, `${itemCode}-second`, prescription.itemCode],
          };
          const medication = { medication: { itemCode: itemCodes } };
          await db.medicationIngredient.deleteMany({
            where: { medicationVersion: medication },
          });
          await db.medicationVersion.deleteMany({ where: medication });
          await db.catalogEntry.deleteMany({ where: medication });
          await db.medication.deleteMany({ where: { itemCode: itemCodes } });
          await db.catalogImport.deleteMany({ where: { sourceSha256: hash } });
          await db.ingredient.deleteMany({
            where: { id: { in: [key, prescription.whoInn] } },
          });
        });
      }
    });
  },
  20000
);
