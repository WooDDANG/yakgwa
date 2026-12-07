import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, test } from "vitest";
import type { z } from "zod";
import {
  buildContracts,
  contractId,
  generatedNotice,
  serializeContract,
} from "../src/api/contracts.js";
import {
  assessmentRequest,
  assessmentResult,
  followUpAnswer,
  followUpQuestion,
} from "../src/dto/assessment.dto.js";

/**
 * 판정 계약(#277, ADR-0009). 원본은 BE Zod이고 `contracts/assessment/`의 JSON Schema는 생성물이다.
 * 공통 fixture는 FE·AI도 같은 파일로 검증하므로, BE의 Zod 검증기와 생성한 JSON Schema가
 * fixture마다 같은 결과를 내야 한다.
 */
const contractsDir = resolve(import.meta.dirname, "../../contracts");
const fixturesDir = join(contractsDir, "assessment/fixtures");

const zodContracts: Record<string, z.ZodType> = {
  request: assessmentRequest,
  result: assessmentResult,
  question: followUpQuestion,
  answer: followUpAnswer,
};

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

function fixtures(name: string, kind: "valid" | "invalid") {
  const dir = join(fixturesDir, name, kind);
  return readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .map((file) => ({ file, data: readJson(join(dir, file)) }));
}

// 생성해 커밋한 파일을 그대로 쓴다. 계약 소비자(FE·AI)가 읽는 것과 같다.
const ajv = new Ajv2020({ strict: true, validateFormats: false });
for (const name of Object.keys(zodContracts)) {
  ajv.addSchema(
    readJson(join(contractsDir, `assessment/${name}.schema.json`)) as object
  );
}

test("커밋한 계약 생성물이 지금의 Zod 정의와 같다", () => {
  const generated = buildContracts();
  expect(Object.keys(generated).sort()).toEqual(
    Object.keys(zodContracts)
      .map((name) => `assessment/${name}.schema.json`)
      .sort()
  );
  for (const [path, schema] of Object.entries(generated)) {
    expect(readFileSync(join(contractsDir, path), "utf8"), path).toBe(
      serializeContract(schema)
    );
  }
});

test("계약은 Draft 2020-12이고 $id가 있으며 생성물이라고 표시된다", () => {
  for (const [path, schema] of Object.entries(buildContracts())) {
    const name = path.replace(/^assessment\/|\.schema\.json$/g, "");
    expect(schema, path).toMatchObject({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $id: contractId("assessment", name),
      $comment: generatedNotice,
    });
  }
});

test("판정 요청과 판정 결과는 추가 질문·답변 계약을 $id로 참조한다", () => {
  const files = buildContracts();
  expect(JSON.stringify(files["assessment/request.schema.json"])).toContain(
    `"$ref":"${contractId("assessment", "answer")}"`
  );
  expect(JSON.stringify(files["assessment/result.schema.json"])).toContain(
    `"$ref":"${contractId("assessment", "question")}"`
  );
});

describe.each(Object.entries(zodContracts))("%s 공통 fixture", (name, zod) => {
  const validate = ajv.getSchema(contractId("assessment", name))!;
  const valid = fixtures(name, "valid");
  const invalid = fixtures(name, "invalid");

  test("유효·무효 fixture가 하나 이상씩 있다", () => {
    expect(valid.length).toBeGreaterThan(0);
    expect(invalid.length).toBeGreaterThan(0);
  });

  test.each(valid)("유효: $file", ({ data }) => {
    expect(zod.safeParse(data).error).toBeUndefined();
    expect(validate(data), JSON.stringify(validate.errors)).toBe(true);
  });

  test.each(invalid)("무효: $file", ({ data }) => {
    expect(zod.safeParse(data).success).toBe(false);
    expect(validate(data)).toBe(false);
  });
});
