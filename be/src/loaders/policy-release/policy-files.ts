import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
  ingredientClassificationFile,
  ingredientGroupFile,
  ingredientLinkFile,
  medicationFile,
  regulationFile,
  releaseFile,
  sourceFile,
  type PolicyMedication,
  type PolicyRegulation,
  type PolicySource,
  type PolicySourceSet,
} from "../../entity/policy-source.js";
import {
  jpReferenceFile,
  jpReferenceProblems,
  jpReferenceTables,
  type JpReference,
  type JpReferenceTable,
} from "../../entity/jp-reference.js";
import { ruleHandlerFor } from "../../policies/rule-handlers.js";
import type { SnapshotTextLookup } from "./snapshot-text.js";

/**
 * Git 정책 원본(`data/policies/`)의 항목별 JSON 파일 형식(ADR-0006 보충).
 * 파일 이름(확장자 제외)이 안정 ID이고, 경로는 `data/policies/` 기준이다.
 */

const POLICY_ROOT = "data/policies";
const paths = {
  release: /^release\.json$/,
  medication: /^medications\/(\d{9})\.json$/,
  source: /^sources\/([a-z0-9][a-z0-9-]*)\.json$/,
  group: /^ingredient-groups\/([a-z0-9][a-z0-9-]*)\.json$/,
  jpReference: /^jp-reference\/([a-z_]+)\.json$/,
  link: /^ingredient-links\/([A-Z]{2})\.json$/,
  classification: /^ingredient-classifications\/([A-Z]{2})\.json$/,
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

/** 원문 인용문을 비교할 때 쓰는 정규화: NFKC로 바꾸고 모든 공백을 지운다. */
export function normalizeQuote(text: string) {
  return text.normalize("NFKC").replace(/\s+/gu, "");
}

export interface ParsePolicyOptions {
  /**
   * 원문 스냅샷 해시로 본문을 찾는 함수. 주면 근거의 인용문(`quote`)이 연결된 원문 스냅샷에 실제로
   * 있는지(NFKC 정규화, 공백 무시 정확 일치) 검사한다. 본문에 인용문이 없으면 실패하고, 스냅샷 본문 자체를
   * 찾지 못하면 실패하지 않고 `onWarning`으로 알린다(#450 결정: 스냅샷 없음은 경고).
   * 주지 않으면 인용문의 모양만 검사한다(적재 전 점검처럼 원문 스냅샷 폴더가 없는 곳).
   */
  snapshotText?: SnapshotTextLookup;
  /**
   * 스냅샷 본문이 없을 때 인용문의 `quoteLocation.file`(예: `normalized/laws/egov-narcotics-act.md`)로
   * 원문 파일 본문을 찾는 함수(#450 방식 C). 없으면 `undefined`.
   */
  fileText?: (path: string) => string | undefined;
  /** 검증하지 못했지만 적재는 막지 않는 일(스냅샷 본문을 찾지 못함 등)을 알린다. */
  onWarning?: (message: string) => void;
}

/** `data/policies/` 기준 경로 → 내용 목록을 검증해 적재할 정책 원본으로 바꾼다. */
export function parsePolicyFiles(
  files: ReadonlyMap<string, string>,
  { snapshotText, fileText, onWarning }: ParsePolicyOptions = {}
) {
  const errors = new PolicyFileErrors();
  let reviewedOn: string | null = null;
  let coverage: PolicySourceSet["coverage"] = {};
  const medications: PolicyMedication[] = [];
  const sources = new Map<string, PolicySource>();
  const groups = new Map<string, string[]>();
  const classifications: PolicySourceSet["classifications"] = {};
  const classificationPaths = new Map<string, string>();
  const ingredientLinks: PolicySourceSet["ingredientLinks"] = {};
  const jpTables: Partial<Record<JpReferenceTable, unknown[]>> = {};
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
      const release = errors.parse(path, releaseFile, contents);
      reviewedOn = release?.reviewedOn ?? null;
      coverage = release?.coverage ?? {};
    } else if ((match = path.match(paths.medication))) {
      const item = errors.parse(path, medicationFile, contents);
      if (item) medications.push({ ...item, itemCode: match[1] });
    } else if ((match = path.match(paths.source))) {
      const source = errors.parse(path, sourceFile, contents);
      if (source) sources.set(match[1], { ...source, id: match[1] });
    } else if ((match = path.match(paths.group))) {
      const group = errors.parse(path, ingredientGroupFile, contents);
      if (group) groups.set(match[1], group.ingredients);
    } else if ((match = path.match(paths.classification))) {
      const list = errors.parse(path, ingredientClassificationFile, contents);
      if (list) {
        classifications[match[1]] = Object.fromEntries(
          Object.entries(list.ingredients).map(([whoInn, entry]) => [
            whoInn,
            { ...entry, schedule: entry.schedule ?? null },
          ])
        );
        classificationPaths.set(match[1], path);
      }
    } else if ((match = path.match(paths.jpReference))) {
      const table = match[1] as JpReferenceTable;
      if (!jpReferenceTables.includes(table)) {
        errors.add(path, `일본 참조 데이터에 없는 테이블 ${table}`);
        continue;
      }
      const file = errors.parse(path, jpReferenceFile(table), contents);
      if (file) jpTables[table] = file.rows;
    } else if ((match = path.match(paths.link))) {
      const table = errors.parse(path, ingredientLinkFile, contents);
      if (table) ingredientLinks[match[1]] = table;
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

  for (const [country, list] of Object.entries(classifications)) {
    for (const [whoInn, { basis }] of Object.entries(list)) {
      for (const { sourceId } of basis) {
        const source = sources.get(sourceId);
        if (!source)
          errors.add(
            classificationPaths.get(country)!,
            `${whoInn}의 근거 출처 ${sourceId}가 없음`
          );
        else if (!source.snapshot)
          errors.add(
            classificationPaths.get(country)!,
            `${whoInn}의 근거 출처 ${sourceId}는 원문 스냅샷이 없는 참조 출처라 근거가 될 수 없음`
          );
      }
    }
  }

  const jpReference = checkJpReference(
    jpTables,
    classifications["JP"],
    ingredientLinks["JP"],
    errors
  );

  const regulationIds = new Set<string>();
  const regulations = parsedRegulations.map(({ path, target, ...rule }) => {
    if (regulationIds.has(rule.id)) errors.add(path, `규정 ID ${rule.id} 중복`);
    regulationIds.add(rule.id);
    const handler = ruleHandlerFor(rule.ruleType);
    if (!handler) errors.add(path, `ruleType ${rule.ruleType}를 모름`);
    else {
      if (!handler.parameterSchema.safeParse(rule.parameters).success) {
        errors.add(path, `parameters가 ${rule.ruleType} 형식과 맞지 않음`);
      }
      if (!handler.acceptedTargets.includes(target.type)) {
        errors.add(
          path,
          `target.type ${target.type}은 ${rule.ruleType}의 적용 대상 유형이 아님`
        );
      }
    }
    for (const { sourceId, quote, quoteLocation } of rule.evidence) {
      const source = sources.get(sourceId);
      if (!source) errors.add(path, `출처 ${sourceId}가 없음`);
      else if (!source.snapshot) {
        errors.add(
          path,
          `출처 ${sourceId}는 원문 스냅샷이 없는 참조 출처라 근거가 될 수 없음`
        );
      } else if (quote !== undefined && snapshotText) {
        const fromFile =
          quoteLocation?.file !== undefined
            ? fileText?.(quoteLocation.file)
            : undefined;
        // 마크다운 원문 파일의 표 구분자(`|`)와 줄머리 목록 표시(`- `)는 인용문에 없으므로 비교에서 뺀다.
        const texts = [
          snapshotText(source.snapshot.sha256),
          fromFile?.replaceAll("|", " ").replace(/^[ \t]*[-*][ \t]+/gmu, ""),
        ].filter((text): text is string => text !== undefined);
        if (texts.length === 0) {
          onWarning?.(
            `${path}: 출처 ${sourceId}의 원문 스냅샷(${source.snapshot.sha256})을 찾지 못해 인용문을 확인하지 못했습니다`
          );
        } else if (
          !normalizeQuote(quote) ||
          !texts.some((text) =>
            normalizeQuote(text).includes(normalizeQuote(quote))
          )
        ) {
          errors.add(
            path,
            `출처 ${sourceId}의 원문 스냅샷에 인용문이 없음: ${quote.slice(0, 60)}`
          );
        }
      }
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
    coverage,
    classifications,
    ingredientLinks,
    jpReference,
    medications,
    sources: [...sources.values()],
    regulations,
  } satisfies PolicySourceSet;
}

/**
 * 일본 참조 데이터를 검증한다(#458). 파일이 하나도 없으면 `null`(적재하지 않음)이고, 하나라도 있으면
 * 15개 테이블이 모두 있어야 한다. 기본 키·외래 키·근거 인용 검증을 통과해야 하고, 같은 정책 원본의
 * 성분 분류 목록(#452)과 성분 연결표(#456)가 이 데이터와 어긋나지 않아야 한다.
 */
function checkJpReference(
  tables: Partial<Record<JpReferenceTable, unknown[]>>,
  classification: PolicySourceSet["classifications"][string] | undefined,
  link: PolicySourceSet["ingredientLinks"][string] | undefined,
  errors: PolicyFileErrors
): JpReference | null {
  const present = jpReferenceTables.filter((table) => tables[table]);
  if (present.length === 0) return null;
  const missing = jpReferenceTables.filter((table) => !tables[table]);
  if (missing.length) {
    errors.add(
      "jp-reference",
      `테이블 파일이 없음: ${missing.map((table) => `${table}.json`).join(", ")}`
    );
    return null;
  }
  const reference = tables as unknown as JpReference;
  for (const problem of jpReferenceProblems(reference)) {
    errors.add("jp-reference", problem);
  }
  const categories = new Set(
    reference.control_categories.map((c) => c.category_code)
  );
  const schedules = new Set(
    reference.psychotropic_schedules.map((s) => s.schedule_code)
  );
  for (const [whoInn, entry] of Object.entries(classification ?? {})) {
    if (entry.code !== "NOT_LISTED" && !categories.has(entry.code)) {
      errors.add(
        "ingredient-classifications/JP.json",
        `${whoInn}의 분류 코드 ${entry.code}가 일본 참조 데이터의 분류(control_categories)에 없음`
      );
    }
    if (entry.schedule && !schedules.has(entry.schedule)) {
      errors.add(
        "ingredient-classifications/JP.json",
        `${whoInn}의 종별 ${entry.schedule}가 일본 참조 데이터의 향정 종별에 없음`
      );
    }
  }
  const substances = new Map(
    reference.substances.map((s) => [s.substance_id, s])
  );
  const categoriesOf = new Map<number, Set<string>>();
  for (const {
    substance_id,
    category_code,
  } of reference.substance_categories) {
    categoriesOf.set(
      substance_id,
      (categoriesOf.get(substance_id) ?? new Set()).add(category_code)
    );
  }
  const linkProblem = (message: string) =>
    errors.add("ingredient-links/JP.json", message);
  for (const [id, linked] of Object.entries(link?.substances ?? {})) {
    const row = substances.get(Number(id));
    if (!row) {
      linkProblem(`물질 ${id}가 일본 참조 데이터에 없음`);
      continue;
    }
    if (row.list_id !== linked.listId)
      linkProblem(
        `물질 ${id}의 목록이 다름(${linked.listId} ≠ ${row.list_id})`
      );
    if ((row.schedule_code ?? null) !== linked.scheduleCode)
      linkProblem(`물질 ${id}의 향정 종별이 다름`);
    const expected = [...(categoriesOf.get(row.substance_id) ?? [])].sort();
    if (
      JSON.stringify(expected) !== JSON.stringify([...linked.categories].sort())
    )
      linkProblem(
        `물질 ${id}의 분류가 다름(${linked.categories} ≠ ${expected})`
      );
  }
  for (const [code, ingredient] of Object.entries(link?.ingredients ?? {})) {
    for (const { substanceId } of ingredient.links) {
      if (!substances.has(substanceId))
        linkProblem(
          `${code}가 잇는 물질 ${substanceId}가 일본 참조 데이터에 없음`
        );
    }
  }
  return reference;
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

/**
 * 폴더(`data/policies/`와 같은 구조)에서 정책 원본 파일을 읽는다. 커밋에서 읽을 때와 같은 파일을
 * 건너뛴다. 격리 판정 실행(#323)이 저장소 사본의 정책 원본을 읽을 때 쓴다.
 */
export async function readPolicyFilesFromDirectory(root: string) {
  const files = new Map<string, string>();
  for (const entry of await readdir(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const key = relative(root, path).split(sep).join("/");
    if (ignored.test(key)) continue;
    files.set(key, await readFile(path, "utf8"));
  }
  return files;
}
