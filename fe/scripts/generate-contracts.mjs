/**
 * `contracts/assessment/*.schema.json`(BE Zod 생성물, ADR-0009)에서 FE 판정 계약 타입을 만든다.
 *
 * - `node scripts/generate-contracts.mjs`: `src/contracts/assessment.generated.ts`를 다시 쓴다.
 * - `node scripts/generate-contracts.mjs --check`: 커밋한 파일이 계약에서 다시 만든 결과와 다르면
 *   알리고 종료 코드 1로 끝난다. CI와 `pnpm run check:push`가 이 모드로 검사한다.
 *
 * 네트워크를 쓰지 않는다. 계약끼리의 `$ref`(`urn:yakgwa:contract:assessment:<이름>`)는
 * 같은 파일에 만든 타입 이름으로 바꿔 참조한다.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "json-schema-to-typescript";

const feDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contractsDir = resolve(feDir, "../contracts/assessment");
const outputPath = resolve(feDir, "src/contracts/assessment.generated.ts");
const prettierConfig = JSON.parse(
  readFileSync(resolve(feDir, "../.prettierrc"), "utf8")
);

const group = "assessment";
// 계약 이름과 FE 타입 이름. 이름은 BE Zod 정의(be/src/dto/assessment.dto.ts)를 따른다.
const contracts = [
  ["request", "AssessmentRequest"],
  ["result", "AssessmentResult"],
  ["question", "FollowUpQuestion"],
  ["answer", "FollowUpAnswer"],
];
const typeNameById = new Map(
  contracts.map(([name, typeName]) => [
    `urn:yakgwa:contract:${group}:${name}`,
    typeName,
  ])
);

/** 계약끼리의 `$ref`를 같은 파일의 타입 이름으로 바꾼다. 모르는 `$ref`면 생성을 멈춘다. */
function replaceContractRefs(node) {
  if (Array.isArray(node)) return node.map(replaceContractRefs);
  if (node === null || typeof node !== "object") return node;
  if (typeof node.$ref === "string") {
    const typeName = typeNameById.get(node.$ref);
    if (!typeName) throw new Error(`알 수 없는 계약 참조입니다: ${node.$ref}`);
    return { tsType: typeName };
  }
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [
      key,
      replaceContractRefs(value),
    ])
  );
}

const banner = `/**
 * 생성물: 직접 고치지 마세요.
 * contracts/${group}/*.schema.json(BE Zod 생성물, ADR-0009)에서 \`pnpm run contracts:generate\`로 만든다.
 * 계약을 바꾸려면 BE Zod 정의를 고친 뒤 다시 생성한다.
 */`;

const parts = [];
for (const [name, typeName] of contracts) {
  const raw = JSON.parse(
    readFileSync(resolve(contractsDir, `${name}.schema.json`), "utf8")
  );
  // `$id`·`$comment`·`$schema`는 타입에 쓰지 않는다. 타입 이름은 `typeName`이다.
  const { $id: _id, $comment: _comment, $schema: _schema, ...schema } = raw;
  const ts = await compile(replaceContractRefs(schema), typeName, {
    bannerComment: "",
    additionalProperties: false,
    strictIndexSignatures: true,
    ignoreMinAndMaxItems: true,
    format: true,
    style: prettierConfig,
    $refOptions: { resolve: { external: false } },
  });
  parts.push(ts.trim());
}
const content = `${banner}\n\n${parts.join("\n\n")}\n`;

if (process.argv.includes("--check")) {
  let current = null;
  try {
    current = readFileSync(outputPath, "utf8");
  } catch {
    // 파일이 없으면 다르다고 본다.
  }
  if (current !== content) {
    console.error(
      "FE 계약 타입이 contracts/의 JSON Schema와 맞지 않습니다. `pnpm run contracts:generate`로 다시 만드세요.\n- fe/src/contracts/assessment.generated.ts"
    );
    process.exitCode = 1;
  } else {
    console.log("FE 계약 타입이 contracts/의 JSON Schema와 같습니다.");
  }
} else {
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, content);
  console.log("생성: fe/src/contracts/assessment.generated.ts");
}
