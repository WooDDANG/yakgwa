import { createHash } from "node:crypto";
import type { PrismaClient } from "../generated/prisma/client.js";
import { loadPolicyRelease } from "./policy-release/load-policy-release.js";
import { createPolicyReleaseStore } from "../repositories/policy-release.js";

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

// 정책 원본 파일 이름 규칙(9자리 품목기준코드)에 맞춘 가상 코드
const demoItemCode = (hash: string) =>
  String(100_000_000 + (parseInt(hash.slice(0, 12), 16) % 900_000_000));

export function demoFixture(key: string) {
  const hash = sha256(key);
  return {
    hash,
    policyCommitSha: hash.slice(0, 40),
    itemCode: demoItemCode(hash),
    productName: `가상 정제 ${key}`,
    // 본인 1일 복용량 추가 질문(ADR-0008)을 재현하는 가상 전문의약품
    prescription: {
      itemCode: demoItemCode(sha256(`${key}:prescription`)),
      productName: `가상 전문 정제 ${key}`,
      whoInn: `${key}-prescription`,
    },
    reviewedOn: new Date("2026-12-04"),
    url: "https://example.test/regulation",
  };
}

/** 가상 데모 데이터를 정책 원본 파일 형식(ADR-0006 보충)으로 만든다. */
export function demoPolicyFiles(key: string) {
  const { hash, itemCode, productName, prescription, url } = demoFixture(key);
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  // 일본 며칠분 기준: 일반의약품은 허가 1일 최대 복용량, 전문의약품은 본인 1일 복용량으로 계산한다.
  const daysSupply = (
    medicationClass: "OTC" | "PRESCRIPTION",
    maxDays: number,
    doseSource: "APPROVED_MAX" | "TRAVELER"
  ) =>
    json({
      direction: "IMPORT",
      effectiveFrom: "2026-12-04",
      target: { type: "MEDICATION_CLASS", medicationClass },
      ruleType: "days_supply_limit",
      parameters: { maxDays, doseSource, onExceed: "APPROVAL_REQUIRED" },
      evidence: [{ sourceId: key, locator: "제2조" }],
    });
  return new Map([
    ["release.json", json({ reviewedOn: "2026-12-04" })],
    [
      `medications/${itemCode}.json`,
      json({
        catalogSha256: hash,
        productName,
        dosageForm: "정제",
        medicationClass: "OTC",
        maxDaily: { quantity: "3", unit: "tablet" },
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
      `medications/${prescription.itemCode}.json`,
      json({
        catalogSha256: hash,
        productName: prescription.productName,
        dosageForm: "정제",
        medicationClass: "PRESCRIPTION",
        ingredients: [
          {
            whoInn: prescription.whoInn,
            amount: "10",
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
    [
      `regulations/JP/${key}-otc-days.json`,
      daysSupply("OTC", 60, "APPROVED_MAX"),
    ],
    [
      `regulations/JP/${key}-prescription-days.json`,
      daysSupply("PRESCRIPTION", 30, "TRAVELER"),
    ],
  ]);
}

/** 가상 카탈로그 행을 넣고, 정책 원본 적재 경로로 가상 정책 버전을 적재·활성화한다. */
export async function seedDemoFixture(prisma: PrismaClient, key: string) {
  const {
    hash,
    policyCommitSha,
    itemCode,
    productName,
    prescription,
    reviewedOn,
    url,
  } = demoFixture(key);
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
      for (const product of [{ itemCode, productName }, prescription]) {
        const medication = await db.medication.upsert({
          where: { itemCode: product.itemCode },
          create: { itemCode: product.itemCode },
          update: {},
        });
        await db.catalogEntry.upsert({
          where: {
            catalogImportId_itemCode: {
              catalogImportId: catalogImport.id,
              itemCode: product.itemCode,
            },
          },
          create: {
            catalogImportId: catalogImport.id,
            medicationId: medication.id,
            itemCode: product.itemCode,
            productName: product.productName,
          },
          update: {},
        });
      }
    });
  }
  return loadPolicyRelease(createPolicyReleaseStore(prisma), {
    commitSha: policyCommitSha,
    files: demoPolicyFiles(key),
    environment: key,
  });
}
