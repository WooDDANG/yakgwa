/**
 * BE Zod 정의에서 `contracts/`의 계약 JSON Schema, 판정 엔진 capability 목록, 출처 목록을 만든다
 * (ADR-0009, #268, ADR-0011).
 *
 * - `tsx src/loaders/generate-contracts.ts`: 생성물을 다시 쓴다.
 * - `tsx src/loaders/generate-contracts.ts --check`: 생성물이 Zod 정의와 다르거나, 생성하지 않은
 *   스키마 파일이 묶음 폴더에 있으면 차이를 출력하고 종료 코드 1로 끝난다. CI가 이 모드로 검사한다.
 */
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildGeneratedFiles,
  contractGroupNames,
  ruleCapabilitiesPath,
  serializeContract,
  sourceCatalogPath,
} from "../api/contracts.js";
import { readSourceRecords } from "./source-records.js";

// src/loaders와 dist/loaders 모두 저장소 루트에서 세 단계 아래다.
const contractsDir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../contracts"
);

function readIfExists(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

const check = process.argv.includes("--check");
const expected = new Map(
  Object.entries(buildGeneratedFiles(readSourceRecords())).map(
    ([path, schema]) => [path, serializeContract(schema)]
  )
);

const stale: string[] = [];
for (const [path, content] of expected) {
  const file = join(contractsDir, path);
  if (readIfExists(file) === content) continue;
  if (check) {
    stale.push(`${path}: Zod 정의와 다르거나 없습니다`);
  } else {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    console.log(`생성: contracts/${path}`);
  }
}

// 묶음 폴더에 남은, 더는 생성하지 않는 스키마 파일과 capability·출처 목록 폴더에 남은 JSON 파일
const generatedFolders: [folder: string, suffix: string][] = [
  ...contractGroupNames.map((group): [string, string] => [
    group,
    ".schema.json",
  ]),
  [dirname(ruleCapabilitiesPath), ".json"],
  [dirname(sourceCatalogPath), ".json"],
];
for (const [group, suffix] of generatedFolders) {
  let names: string[] = [];
  try {
    names = readdirSync(join(contractsDir, group));
  } catch {
    continue;
  }
  for (const name of names) {
    const path = `${group}/${name}`;
    if (!name.endsWith(suffix) || expected.has(path)) continue;
    if (check) {
      stale.push(`${path}: 더는 생성하지 않는 파일입니다`);
    } else {
      rmSync(join(contractsDir, path));
      console.log(`삭제: contracts/${path}`);
    }
  }
}

if (stale.length > 0) {
  console.error(
    [
      "계약 생성물이 BE Zod 정의와 맞지 않습니다. `pnpm run contracts:generate`로 다시 만드세요.",
      ...stale.map((line) => `- contracts/${line}`),
    ].join("\n")
  );
  process.exitCode = 1;
} else if (check) {
  console.log(`계약 생성물 ${expected.size}개가 BE 정의와 같습니다.`);
}
