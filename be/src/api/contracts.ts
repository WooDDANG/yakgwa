import { z } from "zod";
import {
  assessmentRequest,
  assessmentResult,
  followUpAnswer,
  followUpQuestion,
} from "../dto/assessment.dto.js";
import { regulationDelta } from "../dto/regulation-delta.dto.js";
import { regulationDeltaV3 } from "../dto/regulation-delta-v3.dto.js";
import { sourceRecord, type SourceRecord } from "../dto/source-record.dto.js";
import { ruleHandlers } from "../policies/rule-handlers.js";

/**
 * `contracts/`에 생성하는 계약 묶음. 원본은 BE Zod이고(ADR-0009),
 * 각 계약은 `contracts/<묶음>/<이름>.schema.json`에 `$id` `urn:yakgwa:contract:<묶음>:<이름>`으로 쓴다.
 * 계약끼리는 `$id`로 참조하므로 검증기에 같은 묶음의 스키마를 함께 등록해야 한다.
 */
const contractGroups = {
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
} satisfies Record<string, Record<string, z.ZodType>>;

export type ContractGroup = keyof typeof contractGroups;

export const generatedNotice =
  "생성물: BE Zod 정의(be/src/dto/)에서 `pnpm run contracts:generate`로 만든다. 직접 고치지 말고 Zod 정의를 고친 뒤 다시 생성한다.";

export function contractId(group: string, name: string): string {
  return `urn:yakgwa:contract:${group}:${name}`;
}

/**
 * 계약 묶음의 JSON Schema(Draft 2020-12)를 만든다. 반환값의 키는 `contracts/` 기준 상대 경로다.
 *
 * Zod가 받아들이는 입력을 표현하도록 `io: "input"`으로 만든다. 그래서 `z.strictObject`는
 * 다른 필드를 막고(`additionalProperties: false`), `z.object`는 다른 필드를 허용한다
 * (Zod도 다른 필드를 버리고 통과시킨다). 판정 응답은 판정 결과에 조회 기록 필드를 더한 것이므로
 * 판정 결과 계약으로 검증할 수 있다.
 */
export function buildContracts(): Record<string, unknown> {
  const files: Record<string, unknown> = {};
  for (const [group, schemas] of Object.entries(contractGroups)) {
    const registry = z.registry<{ id: string }>();
    for (const [name, schema] of Object.entries(schemas)) {
      registry.add(schema, { id: name });
    }
    const generated = z.toJSONSchema(registry, {
      target: "draft-2020-12",
      io: "input",
      unrepresentable: "throw",
      uri: (name) => contractId(group, name),
    });
    for (const [name, schema] of Object.entries(generated.schemas)) {
      const { $schema, $id, ...rest } = schema;
      files[`${group}/${name}.schema.json`] = {
        $schema,
        $id,
        $comment: generatedNotice,
        ...rest,
      };
    }
  }
  return files;
}

/** 판정 엔진 capability 목록의 `contracts/` 기준 경로 */
export const ruleCapabilitiesPath = "capabilities/rule-types.json";

export const capabilitiesNotice =
  "생성물: 판정 엔진의 규칙 handler 목록(be/src/policies/rule-handlers.ts)에서 `pnpm run contracts:generate`로 만든다. 직접 고치지 말고 handler 정의를 고친 뒤 다시 생성한다.";

/**
 * 판정 엔진이 지원하는 규칙 유형(`ruleType`)의 capability 목록(#268).
 * AI 점검기는 이 목록으로 분류 프롬프트의 조건 유형을 만들고, 목록에 없는 조건은
 * 엔진에 없는 유형으로 사람 확인 필요에 보낸다. 파라미터는 handler 스키마의 JSON Schema다.
 */
export function buildRuleCapabilities() {
  return {
    $comment: capabilitiesNotice,
    ruleTypes: ruleHandlers.map((handler) => ({
      ruleType: handler.ruleType,
      description: handler.description,
      acceptedTargets: [...handler.acceptedTargets],
      parameters: z.toJSONSchema(handler.parameterSchema, {
        target: "draft-2020-12",
        io: "input",
        unrepresentable: "throw",
      }),
      possibleInputs: [...handler.possibleInputs],
    })),
  };
}

/** 출처 목록의 `contracts/` 기준 경로 */
export const sourceCatalogPath = "source/catalog.json";

export const sourceCatalogNotice =
  "생성물: 출처 레코드(data/policies/sources/<출처 ID>.json)를 BE Zod(be/src/dto/source-record.dto.ts)로 검증해 `pnpm run contracts:generate`로 만든다. 직접 고치지 말고 출처 레코드를 고친 뒤 다시 생성한다.";

/**
 * 모든 공식 출처의 목록(#324, ADR-0011). 항목은 `urn:yakgwa:contract:source:record`를 따른다.
 * AI는 출처 ID·주소·관할·형식을 이 목록에서만 얻고, 여기 없는 출처 ID를 쓰지 않는다.
 */
export function buildSourceCatalog(records: readonly SourceRecord[]) {
  return {
    $comment: sourceCatalogNotice,
    sources: [...records].sort((a, b) => a.id.localeCompare(b.id)),
  };
}

/**
 * `contracts:generate`가 쓰는 파일 전체(계약 JSON Schema, capability 목록, 출처 목록).
 * 키는 `contracts/` 기준 상대 경로다.
 */
export function buildGeneratedFiles(
  sourceRecords: readonly SourceRecord[]
): Record<string, unknown> {
  return {
    ...buildContracts(),
    [ruleCapabilitiesPath]: buildRuleCapabilities(),
    [sourceCatalogPath]: buildSourceCatalog(sourceRecords),
  };
}

/** 생성한 계약 파일의 내용. 줄 끝과 들여쓰기를 고정해 생성물 비교가 안정적이도록 한다. */
export function serializeContract(schema: unknown): string {
  return `${JSON.stringify(schema, null, 2)}\n`;
}

export const contractGroupNames = Object.keys(
  contractGroups
) as ContractGroup[];
