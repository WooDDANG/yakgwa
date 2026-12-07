import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sourceRecord, type SourceRecord } from "../dto/source-record.dto.js";

/** 출처 레코드 폴더. src/loaders와 dist/loaders 모두 저장소 루트에서 세 단계 아래다. */
export const sourceRecordsDir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../data/policies/sources"
);

/**
 * 작업 트리의 출처 레코드(`data/policies/sources/<출처 ID>.json`)를 모두 읽어 `sourceRecord`로 검증한다
 * (ADR-0011). 파일 이름(확장자 제외)이 출처 ID다. 하나라도 형식에 맞지 않으면 이유를 모아 실패한다.
 */
export function readSourceRecords(dir = sourceRecordsDir): SourceRecord[] {
  const records: SourceRecord[] = [];
  const errors: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -".json".length);
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(join(dir, name), "utf8"));
    } catch (error) {
      errors.push(`${name}: JSON 해석 실패 (${String(error)})`);
      continue;
    }
    const parsed = sourceRecord.safeParse({ id, ...(value as object) });
    if (parsed.success) {
      records.push(parsed.data);
      continue;
    }
    for (const issue of parsed.error.issues) {
      errors.push(
        `${name}: ${issue.path.join(".") || "(최상위)"} ${issue.message}`
      );
    }
  }
  if (errors.length) {
    throw new Error(`출처 레코드 검증 실패\n${errors.join("\n")}`);
  }
  return records;
}
