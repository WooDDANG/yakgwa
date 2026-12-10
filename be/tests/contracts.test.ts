import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, test } from "vitest";
import type { z } from "zod";
import {
  buildContracts,
  buildRuleCapabilities,
  buildSourceCatalog,
  contractId,
  generatedNotice,
  ruleCapabilitiesPath,
  serializeContract,
  sourceCatalogPath,
} from "../src/api/contracts.js";
import { readSourceRecords } from "../src/loaders/source-records.js";
import { ruleHandlers } from "../src/policies/rule-handlers.js";
import {
  assessmentRequest,
  assessmentResult,
  followUpAnswer,
  followUpQuestion,
} from "../src/dto/assessment.dto.js";
import { regulationDelta } from "../src/dto/regulation-delta.dto.js";
import { regulationDeltaV3 } from "../src/dto/regulation-delta-v3.dto.js";
import { sourceRecord } from "../src/dto/source-record.dto.js";

/**
 * 판정·규정 계약(#277, #287, ADR-0009). 원본은 BE Zod이고 `contracts/<묶음>/`의 JSON Schema는 생성물이다.
 * 공통 fixture는 FE·AI도 같은 파일로 검증하므로, BE의 Zod 검증기와 생성한 JSON Schema가
 * fixture마다 같은 결과를 내야 한다.
 */
const contractsDir = resolve(import.meta.dirname, "../../contracts");

const zodContracts: Record<string, Record<string, z.ZodType>> = {
  assessment: {
    request: assessmentRequest,
    result: assessmentResult,
    question: followUpQuestion,
    answer: followUpAnswer,
  },
  regulation: {
    delta: regulationDelta,
    "delta-v3": regulationDeltaV3,
  },
  source: {
    record: sourceRecord,
  },
};
const contractCases = Object.entries(zodContracts).flatMap(([group, schemas]) =>
  Object.entries(schemas).map(([name, zod]) => ({ group, name, zod }))
);

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

function fixtures(group: string, name: string, kind: "valid" | "invalid") {
  const dir = join(contractsDir, group, "fixtures", name, kind);
  return readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .map((file) => ({ file, data: readJson(join(dir, file)) }));
}

// 생성해 커밋한 파일을 그대로 쓴다. 계약 소비자(FE·AI)가 읽는 것과 같다.
const ajv = new Ajv2020({ strict: true, validateFormats: false });
for (const { group, name } of contractCases) {
  ajv.addSchema(
    readJson(join(contractsDir, `${group}/${name}.schema.json`)) as object
  );
}

test("커밋한 계약 생성물이 지금의 Zod 정의와 같다", () => {
  const generated = buildContracts();
  expect(Object.keys(generated).sort()).toEqual(
    contractCases
      .map(({ group, name }) => `${group}/${name}.schema.json`)
      .sort()
  );
  for (const [path, schema] of Object.entries(generated)) {
    expect(readFileSync(join(contractsDir, path), "utf8"), path).toBe(
      serializeContract(schema)
    );
  }
});

test("커밋한 capability 목록이 지금의 규칙 handler 목록과 같다", () => {
  const capabilities = buildRuleCapabilities();
  expect(readFileSync(join(contractsDir, ruleCapabilitiesPath), "utf8")).toBe(
    serializeContract(capabilities)
  );
  expect(capabilities.ruleTypes.map(({ ruleType }) => ruleType)).toEqual(
    ruleHandlers.map(({ ruleType }) => ruleType)
  );
});

test("커밋한 출처 목록이 지금의 출처 레코드와 같고, 항목마다 출처 레코드 계약을 지킨다", () => {
  const catalog = buildSourceCatalog(readSourceRecords());
  expect(readFileSync(join(contractsDir, sourceCatalogPath), "utf8")).toBe(
    serializeContract(catalog)
  );
  const validate = ajv.getSchema(contractId("source", "record"))!;
  for (const record of catalog.sources) {
    expect(validate(record), record.id).toBe(true);
  }
  // 같은 주소를 두 출처 ID가 나눠 갖지 않는다(ADR-0011)
  const urls = catalog.sources.map(({ url }) => url);
  expect(new Set(urls).size).toBe(urls.length);
});

test("출처 레코드가 형식에 맞지 않으면 계약을 만들지 않는다", async () => {
  const dir = await mkdtemp(join(tmpdir(), "yakgwa-sources-"));
  try {
    await writeFile(
      join(dir, "broken.json"),
      JSON.stringify({ authority: "가상 기관", url: "https://example.test" })
    );
    expect(() => readSourceRecords(dir)).toThrow(/broken\.json: kind/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("capability 목록의 파라미터 JSON Schema는 handler의 Zod 스키마와 같은 값을 받는다", () => {
  const samples: Record<string, unknown> = {
    quantity_limit: { maximum: "100", unit: "mg", onExceed: "PROHIBITED" },
    concentration_limit: { maximum: 10, onExceed: "APPROVAL_REQUIRED" },
    days_supply_limit: {
      maxDays: 30,
      doseSource: "TRAVELER",
      onExceed: "APPROVAL_REQUIRED",
    },
    count_limit: {
      maxCount: 24,
      dosageForms: ["연고제"],
      onExceed: "APPROVAL_REQUIRED",
    },
  };
  const checker = new Ajv2020({ strict: true, validateFormats: false });
  for (const { ruleType, parameters } of buildRuleCapabilities().ruleTypes) {
    const validate = checker.compile(parameters);
    const sample = samples[ruleType] ?? {};
    expect(validate(sample), ruleType).toBe(true);
    expect(validate({ ...(sample as object), extra: 1 }), ruleType).toBe(false);
  }
});

test("계약은 Draft 2020-12이고 $id가 있으며 생성물이라고 표시된다", () => {
  for (const [path, schema] of Object.entries(buildContracts())) {
    const [group, file] = path.split("/");
    const name = file.replace(/\.schema\.json$/, "");
    expect(schema, path).toMatchObject({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $id: contractId(group, name),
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

describe.each(contractCases)(
  "$group:$name 공통 fixture",
  ({ group, name, zod }) => {
    const validate = ajv.getSchema(contractId(group, name))!;
    const valid = fixtures(group, name, "valid");
    const invalid = fixtures(group, name, "invalid");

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
  }
);

test("Delta v2의 후보 규정은 정책 원본의 규정 파일 형식으로 검증한다", () => {
  const regulationsDir = resolve(contractsDir, "../data/policies/regulations");
  const add = fixtures("regulation", "delta", "valid").find(
    ({ data }) => (data as { op: string }).op === "ADD"
  )!;
  const validate = ajv.getSchema(contractId("regulation", "delta"))!;
  for (const country of readdirSync(regulationsDir)) {
    for (const file of readdirSync(join(regulationsDir, country))) {
      const delta = structuredClone(add.data) as {
        proposedChanges: { after: unknown }[];
      };
      delta.proposedChanges[0].after = readJson(
        join(regulationsDir, country, file)
      );
      expect(regulationDelta.safeParse(delta).error, file).toBeUndefined();
      expect(validate(delta), file).toBe(true);
    }
  }
});

test("Delta v2의 후보 성분군은 정책 원본의 성분군 파일 형식으로 검증한다", () => {
  const groupsDir = resolve(contractsDir, "../data/policies/ingredient-groups");
  const add = fixtures("regulation", "delta", "valid").find(
    ({ data }) =>
      (data as { op: string; targetKind?: string }).op === "ADD" &&
      (data as { targetKind?: string }).targetKind === "INGREDIENT_GROUP"
  )!;
  const validate = ajv.getSchema(contractId("regulation", "delta"))!;
  for (const file of readdirSync(groupsDir)) {
    const delta = structuredClone(add.data) as {
      proposedChanges: { after: unknown }[];
    };
    delta.proposedChanges[0].after = readJson(join(groupsDir, file));
    expect(regulationDelta.safeParse(delta).error, file).toBeUndefined();
    expect(validate(delta), file).toBe(true);
  }
});
