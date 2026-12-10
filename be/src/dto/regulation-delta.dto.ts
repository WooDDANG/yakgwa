import { z } from "zod";
import { countryCodePattern } from "../entity/destination-class.js";
import {
  ingredientGroupFile,
  regulationFile,
} from "../entity/policy-source.js";

/**
 * Canonical Regulation Delta v2(#287, 설계서 §8.4). 유지보수 실행이 정책 원본의 파일 하나를 어떻게
 * 바꾸자고 하는지 나타낸다. 대상 파일의 종류(`targetKind`)는 둘이다.
 *
 * - `REGULATION`(적지 않으면 이것): 규정 파일 `data/policies/regulations/<나라 코드>/<규정 ID>.json`.
 *   후보 규정과 이전 규정은 정책 원본 적재기가 쓰는 `regulationFile`로 검증한다.
 * - `INGREDIENT_GROUP`(#326): 성분군 파일 `data/policies/ingredient-groups/<성분군 ID>.json`.
 *   성분군의 구성원이 바뀌면 그 성분군을 쓰는 모든 규정이 적재 때 새 버전이 된다(GLOSSARY 성분군).
 *   후보와 이전 값은 `ingredientGroupFile`로 검증한다.
 *
 * JSON Schema로 표현할 수 있는 조건만 둔다. 근거 발췌가 원문 스냅샷의 위치에서 찾아지는지,
 * `beforeRuleRef`가 나라 코드·규정 ID와, `beforeGroupRef`가 성분군 ID와 맞는지, 근거로 정한 시행일이 근거 출처 문서의 업데이트 일자와 같은지,
 * 승인 가능인지는 AI 쪽 검사(`ai/core/delta_v2.py`)가 본다.
 */
export const regulationDeltaContractVersion = "2.0.0";

export const nonEmptyText = z.string().trim().min(1);
export const regulationId = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
export const sha256 = z.string().regex(/^[a-f0-9]{64}$/);

/** 정책 원본 저장소 기준 규정 파일 경로 */
const regulationRef = z
  .string()
  .regex(/^data\/policies\/regulations\/[A-Z]{2}\/[a-z0-9][a-z0-9-]*\.json$/);

/** 정책 원본 저장소 기준 성분군 파일 경로 */
const ingredientGroupRef = z
  .string()
  .regex(/^data\/policies\/ingredient-groups\/[a-z0-9][a-z0-9-]*\.json$/);

/** JSON 값 하나(빠진 값은 받지 않는다). */
export const jsonValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.unknown()),
  z.record(z.string(), z.unknown()),
]);

/**
 * 규정 파일 안의 위치(RFC 6901 JSON Pointer). 규정 파일의 필드 아래만 가리킨다.
 * 문서 전체(`""`)는 ADD·REMOVE에서만 쓴다.
 */
const regulationPointer = z
  .string()
  .regex(
    /^\/(direction|effectiveFrom|effectiveTo|target|ruleType|parameters|evidence|nextActions)(\/([^~/]|~[01])*)*$/
  );

/**
 * 성분군 파일 안의 위치. 구성원 목록 전체(`/ingredients`)나 구성원 하나(`/ingredients/<순번>`)다.
 * 구성원을 더하거나 빼는 변경은 목록 전체의 이전 값과 새 값으로 적는다.
 */
const ingredientGroupPointer = z
  .string()
  .regex(/^\/ingredients(\/(0|[1-9][0-9]*))?$/);

/** 근거 하나: 원문 스냅샷(SHA-256)의 위치와 그 위치에서 그대로 찾을 수 있는 발췌 */
export const deltaEvidence = z.strictObject({
  sourceId: regulationId.meta({
    description:
      "공식 출처 ID(BE 출처 ID, `data/policies/sources/<출처 ID>.json`). 변경 점검기가 원문 스냅샷을 모으는 출처다",
  }),
  snapshotSha256: sha256.meta({
    description: "원문 스냅샷(내려받은 원문)의 SHA-256",
  }),
  locator: nonEmptyText.meta({
    description:
      "원문 스냅샷 안의 위치. `line:<n>`, `line:<n>-<m>`(정규화한 본문 줄, 1부터), `row:<key>`(표 행)",
  }),
  excerpt: nonEmptyText.meta({
    description: "위치에서 찾을 수 있는 원문 발췌",
  }),
});

const shared = {
  contractVersion: z.literal(regulationDeltaContractVersion),
  id: nonEmptyText,
  jurisdiction: z.string().regex(countryCodePattern).meta({
    description:
      "관할 나라 코드. 성분군 변경이면 그 성분군을 쓰는 규정의 나라 코드다",
  }),
  regulatoryArea: z.enum(["CUSTOMS", "PHARMACEUTICAL", "CONTROLLED_SUBSTANCE"]),
  basePolicyCommit: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .meta({ description: "기준 커밋(활성 정책 버전의 머지 커밋)" }),
  evidence: z.array(deltaEvidence).min(1),
  effectiveDateStatus: z
    .enum([
      "CONFIRMED",
      "SOURCE_TEXT_DATE",
      "SOURCE_METADATA_DATE",
      "SNAPSHOT_COLLECTED_DATE",
      "UNVERIFIED",
      "UNKNOWN",
    ])
    .meta({
      description:
        "시행일을 정한 근거(#325, ADR-0012). 시행일은 근거 출처 문서의 업데이트 일자 중 가장 늦은 것이다. SOURCE_TEXT_DATE: 원문에 적힌 개정·갱신 일자, SOURCE_METADATA_DATE: 문서 메타데이터(HTTP Last-Modified 등), SNAPSHOT_COLLECTED_DATE: 원문 스냅샷 수집 시점, CONFIRMED: 사람이 원문으로 확인함. UNVERIFIED(확인하지 않은 시행일)와 UNKNOWN(시행일 불명)은 근거로 정하기 전 값이며, 유지보수 실행이 근거 출처 문서의 업데이트 일자로 덮어쓴다. 시행일은 승인 가능을 막지 않는다",
    }),
  effectiveDate: z.iso.date().nullable(),
  effectiveDateReason: nonEmptyText.optional().meta({
    description:
      "시행일을 고른 사유: 어느 근거 출처의 어떤 일자(원문 발췌, 메타데이터 값, 수집 시각)를 골랐는지. 근거로 정한 시행일에는 반드시 적는다",
  }),
  unresolvedQuestions: z.array(nonEmptyText).meta({
    description:
      "사람이 답해야 할 질문. 하나라도 있으면 승인 가능이 될 수 없다",
  }),
  hypothetical: z.boolean().meta({
    description: "만든 규칙(가상)으로 된 변경. 참이면 승인 가능이 될 수 없다",
  }),
};

/** 폐지·대체 근거. 대체하는 대상은 같은 종류(규정이면 규정, 성분군이면 성분군)다. */
export function removalBasis(replacedBy: string) {
  return z.union([
    z.strictObject({ basis: z.literal("REPEALED") }),
    z.strictObject({
      basis: z.literal("REPLACED"),
      replacedBy: regulationId.meta({ description: replacedBy }),
    }),
  ]);
}

const common = {
  ...shared,
  targetKind: z.literal("REGULATION").optional().meta({
    description: "바꿀 파일의 종류. 적지 않으면 규정 파일(REGULATION)이다",
  }),
  targetRuleId: regulationId.meta({
    description: "바꿀 규정 ID(ADD면 새로 만들 규정 ID)",
  }),
};

/** 새 규정 추가: 문서 전체(`""`)를 완전한 후보 규정으로 만든다. */
const addDelta = z.strictObject({
  ...common,
  op: z.literal("ADD"),
  beforeRuleRef: z.null(),
  proposedChanges: z.tuple([
    z.strictObject({
      path: z.literal(""),
      before: z.null(),
      after: regulationFile,
    }),
  ]),
});

/** 기존 규정의 일부 값 변경 */
const updateDelta = z.strictObject({
  ...common,
  op: z.literal("UPDATE"),
  beforeRuleRef: regulationRef,
  proposedChanges: z
    .array(
      z.strictObject({
        path: regulationPointer,
        before: jsonValue,
        after: jsonValue,
      })
    )
    .min(1),
});

/**
 * 규정 삭제: 폐지나 대체 근거가 있어야 한다. 공식 페이지에서 글이 사라진 것만으로는 폐지로 보지 않는다.
 * 문서 전체(`""`)의 이전 값은 기준 커밋의 규정 파일이다.
 */
const removeDelta = z.strictObject({
  ...common,
  op: z.literal("REMOVE"),
  beforeRuleRef: regulationRef,
  removal: removalBasis("대체하는 규정 ID"),
  proposedChanges: z.tuple([
    z.strictObject({
      path: z.literal(""),
      before: regulationFile,
      after: z.null(),
    }),
  ]),
});

const groupCommon = {
  ...shared,
  targetKind: z.literal("INGREDIENT_GROUP").meta({
    description: "바꿀 파일의 종류: 성분군 파일",
  }),
  targetGroupId: regulationId.meta({
    description:
      "바꿀 성분군 ID(성분군 파일 이름, 확장자 제외. ADD면 새로 만들 성분군 ID)",
  }),
};

/** 새 성분군 추가: 문서 전체(`""`)를 완전한 성분군 파일로 만든다. */
const addGroupDelta = z.strictObject({
  ...groupCommon,
  op: z.literal("ADD"),
  beforeGroupRef: z.null(),
  proposedChanges: z.tuple([
    z.strictObject({
      path: z.literal(""),
      before: z.null(),
      after: ingredientGroupFile,
    }),
  ]),
});

/** 기존 성분군의 구성원 변경(구성원 추가·빼기·이름 바꾸기) */
const updateGroupDelta = z.strictObject({
  ...groupCommon,
  op: z.literal("UPDATE"),
  beforeGroupRef: ingredientGroupRef,
  proposedChanges: z
    .array(
      z.strictObject({
        path: ingredientGroupPointer,
        before: jsonValue,
        after: jsonValue,
      })
    )
    .min(1),
});

/**
 * 성분군 삭제: 폐지나 대체 근거가 있어야 한다. 문서 전체(`""`)의 이전 값은 기준 커밋의 성분군 파일이다.
 * 그 성분군을 쓰는 규정이 남아 있으면 정책 적재 검증에서 실패한다.
 */
const removeGroupDelta = z.strictObject({
  ...groupCommon,
  op: z.literal("REMOVE"),
  beforeGroupRef: ingredientGroupRef,
  removal: removalBasis("대체하는 성분군 ID"),
  proposedChanges: z.tuple([
    z.strictObject({
      path: z.literal(""),
      before: ingredientGroupFile,
      after: z.null(),
    }),
  ]),
});

export const regulationDelta = z.union([
  z.discriminatedUnion("op", [addDelta, updateDelta, removeDelta]),
  z.discriminatedUnion("op", [
    addGroupDelta,
    updateGroupDelta,
    removeGroupDelta,
  ]),
]);

export type RegulationDeltaV2 = z.infer<typeof regulationDelta>;
