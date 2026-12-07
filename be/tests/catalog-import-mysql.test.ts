import { execFile } from "node:child_process";
import {
  cp,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { withTestPrisma } from "./support/mysql.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const run = promisify(execFile);
const fixture = new URL("./fixtures/catalog-import/", import.meta.url);

test.skipIf(!databaseUrl)(
  "카탈로그 CSV를 다시 적재해도 긴 품목명과 복수 성분 행을 한 적재본에 보존한다",
  async () => {
    const input = await mkdtemp(
      join(await realpath(tmpdir()), "yakgwa-catalog-")
    );
    const loadCatalog = () =>
      run(
        "python3",
        ["data-pipeline/korea_catalog.py", "load", "--input", input],
        {
          cwd: new URL("../../", import.meta.url),
          env: { ...process.env, DATABASE_URL: databaseUrl },
        }
      );

    try {
      await withTestPrisma(async (prisma) => {
        const findImports = () =>
          prisma.catalogImport.findMany({
            where: { sourceLocation: input },
            include: { entries: { orderBy: { itemCode: "asc" } } },
          });
        await cp(fixture, input, { recursive: true });
        const products = join(input, "medications_basic.csv");
        const contents = await readFile(products, "utf8");
        await writeFile(
          products,
          contents.replace("가상 품목 B", basename(input))
        );

        expect(await findImports()).toEqual([]);
        await loadCatalog();
        const catalog = await findImports();
        expect(catalog).toHaveLength(1);
        expect(catalog[0]).toMatchObject({
          sourceLocation: input,
          provider: "식품의약품안전처",
        });
        const [{ entries }] = catalog;
        await loadCatalog();
        expect(await findImports()).toEqual(catalog);
        expect(entries.map(({ itemCode }) => itemCode)).toEqual([
          "900000731",
          "900000732",
        ]);
        expect(entries[0]).toMatchObject({
          productName: `가상 품목 ${"ABCDEFGHIJKLMNOPQRSTUVWXYZ".repeat(8)} 끝`,
          manufacturer: "가상 제조사",
          permitStatus: "정상",
          prescriptionClassRaw: "전문의약품",
        });
        expect(JSON.parse(entries[0].ingredientText!)).toEqual([
          {
            materialCode: "001",
            name: "가상 성분",
            materialSequence: "1",
            totalAmountSequence: "1",
            quantity: "01.25",
            unit: "mg",
            quantityBasis: "1정",
          },
          {
            materialCode: "001",
            name: "가상 성분",
            materialSequence: "1",
            totalAmountSequence: "2",
            quantity: "2.50",
            unit: "mg",
            quantityBasis: "2정",
          },
        ]);
        expect(entries[1].ingredientText).toBeNull();
      });
    } finally {
      await rm(input, { recursive: true, force: true });
    }
  },
  30_000
);
