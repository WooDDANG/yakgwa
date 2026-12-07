import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { CatalogImportInput, CatalogItem } from "../entity/catalog.js";
import { importCatalog } from "../repositories/catalog.js";
import { mysqlUrl, withPrisma } from "../repositories/prisma.js";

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

async function readCatalog(
  inputPath: string
): Promise<Pick<CatalogImportInput, "sourceSha256" | "items">> {
  const contents = await readFile(inputPath);
  const sourceSha256 = createHash("sha256").update(contents).digest("hex");
  const lines = contents
    .toString("utf8")
    .replace(/\r?\n$/, "")
    .split(/\r?\n/);
  const items = new Map<string, CatalogItem>();
  for (const [index, line] of lines.entries()) {
    try {
      const row = catalogRow.parse(JSON.parse(line));
      if (items.has(row.itemCode)) throw new Error("중복 품목기준코드");
      const ingredientText = row.ingredients.length
        ? JSON.stringify(row.ingredients)
        : null;
      if (
        Buffer.byteLength(row.productName) > 65_535 ||
        (ingredientText && Buffer.byteLength(ingredientText) > 65_535)
      ) {
        throw new Error("MySQL TEXT 크기 제한 초과");
      }
      items.set(row.itemCode, {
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
  return { sourceSha256, items };
}

const [inputPath, sourceLocation = inputPath] = process.argv.slice(2);
if (!inputPath) {
  throw new Error("적재할 카탈로그 JSONL 파일 경로를 지정하세요.");
}
const databaseUrl = mysqlUrl.safeParse(process.env.DATABASE_URL);
if (!databaseUrl.success) {
  throw new Error("DATABASE_URL에 MySQL 연결 주소를 설정하세요.");
}

const catalog = await readCatalog(inputPath);
await withPrisma(databaseUrl.data, async (prisma) => {
  const { id, reused } = await importCatalog(prisma, {
    ...catalog,
    sourceLocation,
    provider: "식품의약품안전처",
    importedAt: new Date(),
  });
  const status = reused ? "기존 적재본 재사용" : "신규 카탈로그 적재 완료";
  console.info(`${status} (${catalog.items.size}개 품목, ID ${id})`);
});
