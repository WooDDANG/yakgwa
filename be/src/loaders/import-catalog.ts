import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { z } from "zod";
import { Prisma, PrismaClient } from "../generated/prisma/client.js";

const rawValue = z.string().nullable();
const catalogRow = z.strictObject({
  countryCode: z.literal("KR"),
  itemCode: z.string().regex(/^\d{9}$/),
  productName: z.string().refine((value) => value.trim().length > 0),
  manufacturer: z.string().max(191).nullable(),
  permitStatus: z.string().max(191).nullable(),
  prescriptionClass: z.string().max(191).nullable(),
  ingredients: z.array(
    z.strictObject({
      materialCode: z.string().min(1),
      name: z.string().min(1),
      materialSequence: rawValue,
      totalAmountSequence: rawValue,
      quantity: rawValue,
      unit: rawValue,
      quantityBasis: rawValue,
    })
  ),
});

async function readCatalog(inputPath: string) {
  const contents = await readFile(inputPath);
  const sourceSha256 = createHash("sha256").update(contents).digest("hex");
  const lines = contents
    .toString("utf8")
    .replace(/\r?\n$/, "")
    .split(/\r?\n/);
  const entries = new Map<
    string,
    Omit<Prisma.CatalogEntryCreateManyInput, "catalogImportId" | "medicationId">
  >();
  for (const [index, line] of lines.entries()) {
    try {
      const row = catalogRow.parse(JSON.parse(line));
      if (entries.has(row.itemCode)) throw new Error("중복 품목기준코드");
      const ingredientText = row.ingredients.length
        ? JSON.stringify(row.ingredients)
        : null;
      if (
        Buffer.byteLength(row.productName) > 65_535 ||
        (ingredientText && Buffer.byteLength(ingredientText) > 65_535)
      ) {
        throw new Error("MySQL TEXT 크기 제한 초과");
      }
      entries.set(row.itemCode, {
        itemCode: row.itemCode,
        productName: row.productName,
        manufacturer: row.manufacturer,
        permitStatus: row.permitStatus,
        prescriptionClassRaw: row.prescriptionClass,
        ingredientText,
      });
    } catch (error) {
      throw new Error(`카탈로그 JSONL ${index + 1}행: ${String(error)}`);
    }
  }
  return { sourceSha256, entries };
}

async function importCatalog(
  prisma: PrismaClient,
  sourceLocation: string,
  { sourceSha256, entries }: Awaited<ReturnType<typeof readCatalog>>
) {
  const where = { sourceSha256 };
  const itemCodes = [...entries.keys()].sort();
  const batchSize = 500;

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(
        async (db) => {
          const existing = await db.catalogImport.findUnique({ where });
          if (existing) return { id: existing.id, reused: true };

          const catalog = await db.catalogImport.create({
            data: {
              sourceLocation,
              sourceSha256,
              importedAt: new Date(),
              provider: "식품의약품안전처",
            },
          });
          for (let offset = 0; offset < itemCodes.length; offset += batchSize) {
            const batch = itemCodes.slice(offset, offset + batchSize);
            await db.medication.createMany({
              data: batch.map((itemCode) => ({ itemCode })),
              skipDuplicates: true,
            });
            const medications = await db.medication.findMany({
              where: { itemCode: { in: batch } },
              select: { id: true, itemCode: true },
            });
            if (medications.length !== batch.length) {
              throw new Error(
                "품목기준코드에 대응하는 의약품 행이 누락됐습니다."
              );
            }
            await db.catalogEntry.createMany({
              data: medications.map(({ id, itemCode }) => ({
                ...entries.get(itemCode)!,
                medicationId: id,
                catalogImportId: catalog.id,
              })),
            });
          }
          return { id: catalog.id, reused: false };
        },
        { isolationLevel: "ReadCommitted", timeout: 300_000 }
      );
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
      if (error.code === "P2002") {
        const existing = await prisma.catalogImport.findUnique({ where });
        if (existing) return { id: existing.id, reused: true };
      }
      if (error.code !== "P2034" || attempt >= 3) throw error;
    }
  }
}

const [inputPath, sourceLocation = inputPath] = process.argv.slice(2);
if (!inputPath) {
  throw new Error("적재할 카탈로그 JSONL 파일 경로를 지정하세요.");
}
const databaseUrl = z
  .url({ protocol: /^mysql$/ })
  .safeParse(process.env.DATABASE_URL);
if (!databaseUrl.success) {
  throw new Error("DATABASE_URL에 MySQL 연결 주소를 설정하세요.");
}

const catalog = await readCatalog(inputPath);
const prisma = new PrismaClient({
  adapter: new PrismaMariaDb(databaseUrl.data),
});
try {
  const { id, reused } = await importCatalog(prisma, sourceLocation, catalog);
  const status = reused ? "기존 적재본 재사용" : "신규 카탈로그 적재 완료";
  console.info(`${status} (${catalog.entries.size}개 품목, ID ${id})`);
} finally {
  await prisma.$disconnect();
}
