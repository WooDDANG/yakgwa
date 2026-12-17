import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePillImages } from "./mfds-catalog.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

/** 저장소 기본 식약처 낱알 식별 이미지 CSV 경로 */
export const defaultPillIdentificationPath = resolve(
  repoRoot,
  "datasets/medication-reference/korea/pill_identification.csv"
);

/** 파일이 있으면 읽고, 없으면 `null`을 돌려준다. */
export async function readOptionalFile(
  filePath: string
): Promise<Buffer | null> {
  try {
    return await readFile(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** `pill_identification.csv` 파일을 읽어 `item_seq → image_url` 맵을 만든다. 파일이 없으면 빈 맵이다. */
export async function loadPillImagesFromFile(
  filePath = defaultPillIdentificationPath
): Promise<Map<string, string>> {
  const buffer = await readOptionalFile(filePath);
  return buffer ? parsePillImages(buffer.toString("utf8")) : new Map();
}
