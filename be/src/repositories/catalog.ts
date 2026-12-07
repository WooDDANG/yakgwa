import { Prisma, type PrismaClient } from "../generated/prisma/client.js";

export type CatalogEntry = {
  itemCode: string;
  productName: string;
  manufacturer: string | null;
  permitStatus: string | null;
  prescriptionClassRaw: string | null;
  ingredientText: string | null;
};

export type CatalogImportData = {
  sourceSha256: string;
  entries: ReadonlyMap<string, CatalogEntry>;
};

export async function importCatalog(
  prisma: PrismaClient,
  sourceLocation: string,
  { sourceSha256, entries }: CatalogImportData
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
