import { createHash } from "node:crypto";
import type { PrismaClient } from "../generated/prisma/client.js";
import { loadPolicyRelease } from "./policy-release/load-policy-release.js";

export function demoFixture(key: string) {
  const hash = createHash("sha256").update(key).digest("hex");
  return {
    hash,
    policyCommitSha: hash.slice(0, 40),
    // 정책 원본 파일 이름 규칙(9자리 품목기준코드)에 맞춘 가상 코드
    itemCode: String(
      100_000_000 + (parseInt(hash.slice(0, 12), 16) % 900_000_000)
    ),
    productName: `가상 정제 ${key}`,
    reviewedOn: new Date("2026-12-04"),
    url: "https://example.test/regulation",
  };
}

/** 가상 데모 데이터를 정책 원본 파일 형식(ADR-0006 보충)으로 만든다. */
export function demoPolicyFiles(key: string) {
  const { hash, itemCode, productName, url } = demoFixture(key);
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  return new Map([
    ["release.json", json({ reviewedOn: "2026-12-04" })],
    [
      `medications/${itemCode}.json`,
      json({
        catalogSha256: hash,
        productName,
        dosageForm: "정제",
        medicationClass: "OTC",
        ingredients: [
          {
            whoInn: key,
            amount: "30",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
          },
        ],
      }),
    ],
    [
      `sources/${key}.json`,
      json({
        authority: "가상 출처",
        url,
        snapshot: {
          sha256: hash,
          capturedAt: "2026-12-04T00:00:00.000Z",
          location: url,
        },
      }),
    ],
    [
      `regulations/JP/${key}.json`,
      json({
        direction: "IMPORT",
        effectiveFrom: "2026-12-04",
        target: { type: "INGREDIENTS", ingredients: [key] },
        ruleType: "prohibited",
        parameters: {},
        evidence: [{ sourceId: key, locator: "제1조" }],
      }),
    ],
  ]);
}

/** 가상 카탈로그 행을 넣고, 정책 원본 적재 경로로 가상 정책 버전을 적재·활성화한다. */
export async function seedDemoFixture(prisma: PrismaClient, key: string) {
  const { hash, policyCommitSha, itemCode, productName, reviewedOn, url } =
    demoFixture(key);
  const released = await prisma.policyRelease.findUnique({
    where: { policyCommitSha },
  });
  if (!released) {
    await prisma.$transaction(async (db) => {
      const catalogImport = await db.catalogImport.upsert({
        where: { sourceSha256: hash },
        create: {
          sourceLocation: url,
          sourceSha256: hash,
          importedAt: reviewedOn,
          provider: "통합 테스트",
        },
        update: {},
      });
      const medication = await db.medication.upsert({
        where: { itemCode },
        create: { itemCode },
        update: {},
      });
      await db.catalogEntry.upsert({
        where: {
          catalogImportId_itemCode: {
            catalogImportId: catalogImport.id,
            itemCode,
          },
        },
        create: {
          catalogImportId: catalogImport.id,
          medicationId: medication.id,
          itemCode,
          productName,
        },
        update: {},
      });
    });
  }
  return loadPolicyRelease(prisma, {
    commitSha: policyCommitSha,
    files: demoPolicyFiles(key),
    environment: key,
  });
}
