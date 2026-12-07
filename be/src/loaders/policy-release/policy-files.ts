import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { decisionStatuses } from "../../entity/decision-status.js";
import {
  countryCodePattern,
  destinationClasses,
  destinationClassTargets,
  type DestinationClassTarget,
} from "../../entity/destination-class.js";
import type { NextActions } from "../../entity/regulation.js";
import { ruleParameterSchemas } from "../../policies/assessment.js";

/**
 * Git 정책 원본(`data/policies/`)의 항목별 JSON 파일 형식(ADR-0006 보충).
 * 파일 이름(확장자 제외)이 안정 ID이고, 경로는 `data/policies/` 기준이다.
 */

const POLICY_ROOT = "data/policies";
const decimal = z
  .union([z.number().nonnegative(), z.string().regex(/^\d+(?:\.\d+)?$/)])
  .transform(String);
const calendarDate = z.iso.date();
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const nonEmptyText = z.string().trim().min(1);
const medicationClass = z.enum(["OTC", "PRESCRIPTION"]);

/** 판정 상태별 다음 행동 문구. 그 기준이 해당 상태로 판정될 때 보여 준다. */
const nextActions = z.partialRecord(
  z.enum(decisionStatuses),
  nonEmptyText
) satisfies z.ZodType<NonNullable<NextActions>>;

const releaseFile = z.strictObject({ reviewedOn: calendarDate });

const medicationFile = z.strictObject({
  catalogSha256: sha256,
  productName: nonEmptyText,
  manufacturer: nonEmptyText.nullish(),
  dosageForm: nonEmptyText.nullish(),
  category: nonEmptyText.nullish(),
  imageUrl: z.url().nullish(),
  medicationClass,
  maxDaily: z.strictObject({ quantity: decimal, unit: nonEmptyText }).nullish(),
  ingredients: z
    .array(
      z.strictObject({
        whoInn: nonEmptyText,
        amount: decimal.nullable(),
        amountUnit: nonEmptyText.nullable(),
        basisQuantity: decimal,
        basisUnit: nonEmptyText,
        percentage: decimal.nullish(),
      })
    )
    .min(1),
  /** 나라 코드 → 목적지 분류. 검토하지 않은 나라는 적지 않는다. */
  destinationClasses: z
    .record(z.string().regex(countryCodePattern), z.enum(destinationClasses))
    .optional(),
});

const sourceFile = z.strictObject({
  authority: nonEmptyText,
  url: z.url(),
  snapshot: z.strictObject({
    sha256,
    capturedAt: z.iso.datetime(),
    location: nonEmptyText,
  }),
});

const ingredientGroupFile = z.strictObject({
  ingredients: z.array(nonEmptyText).min(1),
});

const regulationFile = z.strictObject({
  direction: z.enum(["IMPORT", "EXPORT"]),
  effectiveFrom: calendarDate,
  effectiveTo: calendarDate.nullish(),
  target: z.union([
    z.strictObject({ type: z.literal("ALL") }),
    z.strictObject({
      type: z.literal("MEDICATION_CLASS"),
      medicationClass,
    }),
    z.strictObject({
      type: z.literal("INGREDIENTS"),
      ingredients: z.array(nonEmptyText).min(1),
    }),
    z.strictObject({
      type: z.literal("INGREDIENTS"),
      ingredientGroup: nonEmptyText,
    }),
    z.strictObject({
      type: z.literal("DESTINATION_CLASS"),
      destinationClass: z.enum(destinationClassTargets),
    }),
  ]),
  ruleType: nonEmptyText,
  parameters: z.record(z.string(), z.unknown()),
  evidence: z
    .array(z.strictObject({ sourceId: nonEmptyText, locator: nonEmptyText }))
    .min(1),
  nextActions: nextActions.optional(),
});

export type PolicyMedication = z.infer<typeof medicationFile> & {
  itemCode: string;
};
export type PolicySource = z.infer<typeof sourceFile> & { id: string };
export type PolicyRegulation = Omit<
  z.infer<typeof regulationFile>,
  "target"
> & {
  id: string;
  countryCode: string;
  targetType: z.infer<typeof regulationFile>["target"]["type"];
  targetMedicationClass: z.infer<typeof medicationClass> | null;
  targetDestinationClass: DestinationClassTarget | null;
  targetIngredients: string[];
  ingredientGroupName: string | null;
};
export type PolicySourceSet = {
  reviewedOn: string;
  medications: PolicyMedication[];
  sources: PolicySource[];
  regulations: PolicyRegulation[];
};

const paths = {
  release: /^release\.json$/,
  medication: /^medications\/(\d{9})\.json$/,
  source: /^sources\/([a-z0-9][a-z0-9-]*)\.json$/,
  group: /^ingredient-groups\/([a-z0-9][a-z0-9-]*)\.json$/,
  regulation: /^regulations\/([A-Z]{2})\/([a-z0-9][a-z0-9-]*)\.json$/,
};
/** 정책 원본이 아닌 설명 파일. 커밋에서 읽을 때 건너뛴다. */
const ignored = /(^|\/)(\.gitkeep|[^/]*\.md)$/;

class PolicyFileErrors {
  readonly messages: string[] = [];
  add(path: string, message: string) {
    this.messages.push(`${path}: ${message}`);
  }
  parse<T>(path: string, schema: z.ZodType<T>, contents: string) {
    let value: unknown;
    try {
      value = JSON.parse(contents);
    } catch (error) {
      this.add(path, `JSON 해석 실패 (${String(error)})`);
      return null;
    }
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues) {
      this.add(path, `${issue.path.join(".") || "(최상위)"} ${issue.message}`);
    }
    return null;
  }
  throwIfAny() {
    if (this.messages.length) {
      throw new Error(`정책 원본 검증 실패\n${this.messages.join("\n")}`);
    }
  }
}

/** `data/policies/` 기준 경로 → 내용 목록을 검증해 적재할 정책 원본으로 바꾼다. */
export function parsePolicyFiles(files: ReadonlyMap<string, string>) {
  const errors = new PolicyFileErrors();
  let reviewedOn: string | null = null;
  const medications: PolicyMedication[] = [];
  const sources = new Map<string, PolicySource>();
  const groups = new Map<string, string[]>();
  const parsedRegulations: (z.infer<typeof regulationFile> & {
    id: string;
    countryCode: string;
    path: string;
  })[] = [];

  for (const [path, contents] of [...files].sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    let match: RegExpMatchArray | null;
    if (paths.release.test(path)) {
      reviewedOn =
        errors.parse(path, releaseFile, contents)?.reviewedOn ?? null;
    } else if ((match = path.match(paths.medication))) {
      const item = errors.parse(path, medicationFile, contents);
      if (item) medications.push({ ...item, itemCode: match[1] });
    } else if ((match = path.match(paths.source))) {
      const source = errors.parse(path, sourceFile, contents);
      if (source) sources.set(match[1], { ...source, id: match[1] });
    } else if ((match = path.match(paths.group))) {
      const group = errors.parse(path, ingredientGroupFile, contents);
      if (group) groups.set(match[1], group.ingredients);
    } else if ((match = path.match(paths.regulation))) {
      const regulation = errors.parse(path, regulationFile, contents);
      if (regulation) {
        parsedRegulations.push({
          ...regulation,
          countryCode: match[1],
          id: match[2],
          path,
        });
      }
    } else {
      errors.add(path, "정책 원본 파일 구조(ADR-0006)에 없는 경로");
    }
  }
  if (!reviewedOn) errors.add("release.json", "검토일(reviewedOn)이 필요함");

  const regulationIds = new Set<string>();
  const regulations = parsedRegulations.map(({ path, target, ...rule }) => {
    if (regulationIds.has(rule.id)) errors.add(path, `규정 ID ${rule.id} 중복`);
    regulationIds.add(rule.id);
    const schema = ruleParameterSchemas.get(rule.ruleType);
    if (!schema) errors.add(path, `ruleType ${rule.ruleType}를 모름`);
    else if (!schema.safeParse(rule.parameters).success) {
      errors.add(path, `parameters가 ${rule.ruleType} 형식과 맞지 않음`);
    }
    for (const { sourceId } of rule.evidence) {
      if (!sources.has(sourceId)) errors.add(path, `출처 ${sourceId}가 없음`);
    }
    let targetIngredients: string[] = [];
    let ingredientGroupName: string | null = null;
    if ("ingredientGroup" in target) {
      ingredientGroupName = target.ingredientGroup;
      const group = groups.get(target.ingredientGroup);
      if (!group) errors.add(path, `성분군 ${target.ingredientGroup}가 없음`);
      targetIngredients = group ?? [];
    } else if ("ingredients" in target) {
      targetIngredients = target.ingredients;
    }
    return {
      ...rule,
      targetType: target.type,
      targetMedicationClass:
        "medicationClass" in target ? target.medicationClass : null,
      targetDestinationClass:
        "destinationClass" in target ? target.destinationClass : null,
      targetIngredients: [...new Set(targetIngredients)].sort(),
      ingredientGroupName,
    } satisfies PolicyRegulation;
  });
  errors.throwIfAny();

  return {
    reviewedOn: reviewedOn!,
    medications,
    sources: [...sources.values()],
    regulations,
  } satisfies PolicySourceSet;
}

const run = promisify(execFile);

/**
 * 작업 트리가 아니라 지정한 커밋에서 `data/policies/` 파일을 읽는다.
 * `directory`는 저장소 안의 아무 경로나 된다.
 */
export async function readPolicyFilesAtCommit(
  directory: string,
  revision: string
) {
  const git = async (cwd: string, ...args: string[]) =>
    (await run("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 })).stdout;
  const repoRoot = (
    await git(directory, "rev-parse", "--show-toplevel")
  ).trim();
  const commitSha = (
    await git(repoRoot, "rev-parse", "--verify", `${revision}^{commit}`)
  ).trim();
  const listed = await git(
    repoRoot,
    "ls-tree",
    "-r",
    "-z",
    "--name-only",
    commitSha,
    "--",
    POLICY_ROOT
  );
  const files = new Map<string, string>();
  for (const path of listed.split("\0").filter(Boolean)) {
    const relative = path.slice(POLICY_ROOT.length + 1);
    if (ignored.test(relative)) continue;
    files.set(relative, await git(repoRoot, "show", `${commitSha}:${path}`));
  }
  return { commitSha, files };
}
