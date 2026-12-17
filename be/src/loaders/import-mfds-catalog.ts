import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { importCatalog } from "../repositories/catalog.js";
import { mysqlUrl, withPrisma } from "../repositories/prisma.js";
import { buildMfdsCatalog, mfdsCatalogFiles } from "./mfds-catalog.js";
import {
  defaultPillIdentificationPath,
  readOptionalFile,
} from "./pill-images.js";

/**
 * 식약처 정규화 CSV 4종이 든 폴더를 카탈로그로 적재한다(ADR-0014). 파일은 저장소에 없고 로컬 폴더에서 읽는다.
 * 원본 해시는 파일별 해시를 이어 붙여 만든다. 같은 해시의 적재본이 있으면 다시 쓰지 않는다.
 */
const [
  inputDirectory,
  sourceLocation = basename(resolve(inputDirectory ?? "")),
] = process.argv.slice(2);
if (!inputDirectory) {
  throw new Error("식약처 정규화 CSV 폴더 경로를 지정하세요.");
}
const databaseUrl = mysqlUrl.safeParse(process.env.DATABASE_URL);
if (!databaseUrl.success) {
  throw new Error("DATABASE_URL에 MySQL 연결 주소를 설정하세요.");
}

const resolvedDirectory = resolve(inputDirectory);
const buffers = await Promise.all(
  mfdsCatalogFiles.map((name) => readFile(join(resolvedDirectory, name)))
);
const pillIdentificationBuffer =
  (await readOptionalFile(
    join(resolvedDirectory, "pill_identification.csv")
  )) ?? (await readOptionalFile(defaultPillIdentificationPath));
const hashEntries = mfdsCatalogFiles.map(
  (name, index) =>
    `${name}:${createHash("sha256").update(buffers[index]).digest("hex")}`
);
if (pillIdentificationBuffer) {
  hashEntries.push(
    `pill_identification.csv:${createHash("sha256").update(pillIdentificationBuffer).digest("hex")}`
  );
}
const sourceSha256 = createHash("sha256")
  .update(hashEntries.join("\n"))
  .digest("hex");
const [products, ingredients, productIngredients, dosage] = buffers.map(
  (buffer) => buffer.toString("utf8")
);
let orphanRows = 0;
const items = buildMfdsCatalog(
  {
    products,
    ingredients,
    productIngredients,
    dosage,
    pillIdentification: pillIdentificationBuffer?.toString("utf8"),
  },
  (_itemCode, rowCount) => {
    orphanRows += rowCount;
  }
);
if (orphanRows) {
  console.warn(
    `품목 목록에 없는 품목의 성분 ${orphanRows}행은 적재하지 않습니다.`
  );
}

await withPrisma(databaseUrl.data, async (prisma) => {
  const { id, reused } = await importCatalog(prisma, {
    items,
    sourceSha256,
    sourceLocation: sourceLocation!,
    provider: "식품의약품안전처",
    importedAt: new Date(),
  });
  const status = reused ? "기존 적재본 재사용" : "신규 카탈로그 적재 완료";
  console.info(`${status} (${items.size}개 품목, ID ${id})`);
});
