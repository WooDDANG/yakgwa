import { demoFixture, seedDemoFixture } from "../src/loaders/demo-fixture.js";
import { randomUUID } from "node:crypto";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import request from "supertest";
import { expect, test } from "vitest";
import { readConfig } from "../src/config/env.js";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { composeApp } from "../src/loaders/compose-app.js";

const databaseUrl = process.env.TEST_DATABASE_URL;

test.skipIf(!databaseUrl)(
  "MySQL에 가상 정책 버전을 재적재하고 같은 버전으로 검색과 판정을 제공한다",
  async () => {
    const prisma = new PrismaClient({
      adapter: new PrismaMariaDb(databaseUrl!),
    });
    const key = randomUUID();
    const { hash, policyCommitSha, itemCode, productName, url } =
      demoFixture(key);
    const config = readConfig({
      DATABASE_URL: databaseUrl,
      SERVICE_ENVIRONMENT: key,
      POLICY_COMMIT_SHA: policyCommitSha,
      AI_SERVICE_URL: "http://127.0.0.1:8000",
      AI_INTERNAL_TOKEN: "test-token",
    });
    try {
      const release = await seedDemoFixture(prisma, key);
      expect((await seedDemoFixture(prisma, key)).id).toBe(release.id);
      const { app, close } = composeApp(config);
      try {
        const search = await request(app)
          .get("/api/medications")
          .query({ q: productName })
          .expect(200);
        expect(search.body.medications).toHaveLength(1);
        expect(search.body.medications[0]).toMatchObject({
          productName,
          manufacturer: null,
          dosageForm: "정제",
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
        const result = await request(app)
          .post("/api/assessments")
          .send({
            destination: "JP",
            medications: [{ medicationId, quantity: 6, unit: "tablet" }],
          })
          .expect(200);
        expect(result.body).toMatchObject({
          policyVersion: release.id,
          policyCommitSha,
          reviewedOn: "2026-12-04",
          medications: [
            {
              medicationId,
              status: "PROHIBITED",
              rules: [{ evidence: [{ url, locator: "제1조" }] }],
            },
          ],
          ingredientTotals: [{ whoInn: key, amount: "180", unit: "mg" }],
        });
        expect(result.body.disclaimer).toBeTruthy();
        expect(result.body.medicationDataVersion).toBe(
          expectedVersion.medicationVersionId
        );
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
      try {
        await prisma.$transaction(async (db) => {
          await db.serviceEnvironment.deleteMany({ where: { id: key } });
          const release = { policyRelease: { policyCommitSha } };
          await db.releaseRegulation.deleteMany({ where: release });
          await db.releaseMedication.deleteMany({ where: release });
          await db.policyRelease.deleteMany({ where: { policyCommitSha } });
          const rule = { regulationVersion: { regulationId: key } };
          await db.regulationEvidence.deleteMany({ where: rule });
          await db.regulationTargetIngredient.deleteMany({ where: rule });
          await db.regulationVersion.deleteMany({
            where: { regulationId: key },
          });
          await db.countryRegulation.deleteMany({ where: { id: key } });
          await db.sourceSnapshot.deleteMany({
            where: { sourceDocumentId: key },
          });
          await db.sourceDocument.deleteMany({ where: { id: key } });
          const medication = { medication: { itemCode } };
          await db.medicationIngredient.deleteMany({
            where: { medicationVersion: medication },
          });
          await db.medicationVersion.deleteMany({ where: medication });
          await db.catalogEntry.deleteMany({ where: medication });
          await db.medication.deleteMany({ where: { itemCode } });
          await db.catalogImport.deleteMany({ where: { sourceSha256: hash } });
          await db.ingredient.deleteMany({ where: { id: key } });
        });
      } finally {
        await prisma.$disconnect();
      }
    }
  },
  20000
);
