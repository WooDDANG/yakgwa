import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import {
  buildMfdsCatalog,
  mfdsCatalogFiles,
} from "../src/loaders/mfds-catalog.js";
import { importCatalog } from "../src/repositories/catalog.js";
import { withTestPrisma } from "./support/mysql.js";

const fixture = new URL("./fixtures/mfds-catalog/", import.meta.url);

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "식약처 카탈로그를 적재하면 판정용 필드와 성분 행이 MySQL에 들어가고, 취하·만료 품목도 상태와 함께 남는다",
  async () => {
    const [products, ingredients, productIngredients, dosage] =
      await Promise.all(
        mfdsCatalogFiles.map((name) => readFile(new URL(name, fixture), "utf8"))
      );
    const items = buildMfdsCatalog({
      products,
      ingredients,
      productIngredients,
      dosage,
    });
    const sourceSha256 = randomBytes(32).toString("hex");

    await withTestPrisma(async (prisma) => {
      const input = {
        items,
        sourceSha256,
        sourceLocation: "tests/fixtures/mfds-catalog",
        provider: "식품의약품안전처",
        importedAt: new Date(),
      };
      const { id } = await importCatalog(prisma, input);
      expect(await importCatalog(prisma, input)).toEqual({ id, reused: true });

      const entries = await prisma.catalogEntry.findMany({
        where: { catalogImportId: id },
        include: { ingredients: true },
        orderBy: { itemCode: "asc" },
      });
      expect(entries).toHaveLength(items.size);
      const byCode = new Map(entries.map((entry) => [entry.itemCode, entry]));

      const actifed = byCode.get("197000053")!;
      expect(actifed).toMatchObject({
        medicationClass: "OTC",
        permitStatus: "정상",
        unitTotalUnit: "mg",
        unitTotalMethod: "unit_with_weight",
        dosageFormClass: "tablet",
        external24Candidate: false,
        maxDailyUnit: "정",
        maxDailyMethod: "per_dose_x_times_far|n=2",
      });
      expect(Number(actifed.unitTotalAmount)).toBe(220);
      expect(Number(actifed.maxDailyUnits)).toBe(3);
      const pseudoephedrine = actifed.ingredients.find(
        (row) => row.materialCode === "M203364"
      );
      expect(pseudoephedrine).toMatchObject({
        unit: "mg",
        baseNameEn: "pseudoephedrine",
        saltSuffixEn: "hydrochloride",
      });
      expect(Number(pseudoephedrine!.amountValue)).toBe(60);

      expect(byCode.get("197000208")).toMatchObject({
        permitStatus: "유효기간만료",
        cancelDate: new Date("2025-07-01T00:00:00Z"),
      });
      expect(byCode.get("197000005")).toMatchObject({ permitStatus: "취하" });
      expect(byCode.get("202203820")).toMatchObject({
        dosageFormClass: "topical",
        external24Candidate: true,
        maxDailyAmount: null,
      });
    });
  },
  30_000
);
