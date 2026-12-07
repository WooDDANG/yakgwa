import { z } from "zod";
import {
  assessmentRequest,
  assessmentResult,
  followUpAnswer,
  followUpQuestion,
} from "../dto/assessment.dto.js";
import { regulationDelta } from "../dto/regulation-delta.dto.js";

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

/** 생성한 계약 파일의 내용. 줄 끝과 들여쓰기를 고정해 생성물 비교가 안정적이도록 한다. */
export function serializeContract(schema: unknown): string {
  return `${JSON.stringify(schema, null, 2)}\n`;
}

export const contractGroupNames = Object.keys(
  contractGroups
) as ContractGroup[];
