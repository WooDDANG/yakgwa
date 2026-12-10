import { isDeepStrictEqual } from "node:util";
import { isRegulationEffective } from "../entity/regulation.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { storedTargetIngredients, toUtcDate } from "./mysql-mappers.js";

/** 이행 전체를 한 트랜잭션, 한 시점의 스냅샷으로 실행한다. */
export const runCurrentPolicyMigration = (
  prisma: PrismaClient,
  options: Parameters<typeof migrateCurrentPolicy>[1]
) =>
  prisma.$transaction((db) => migrateCurrentPolicy(db, options), {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    timeout: 120_000,
  });

const optionalJson = (value: unknown) =>
  value === undefined || value === null
    ? Prisma.DbNull
    : (value as Prisma.InputJsonValue);

/**
 * 현재 정책이 없는 환경(새 개발 DB, 데모 시드)을 방금 적재한 정책 버전으로 채운다.
 * 이미 있거나 더 최근에 적재한 정책 버전이 있으면 바꾸지 않고 false를 돌려준다.
 */
export async function seedCurrentPolicy(
  prisma: PrismaClient,
  releaseId: string
) {
  if (await prisma.currentPolicyState.findUnique({ where: { id: 1 } }))
    return false;
  // 이전 커밋을 다시 활성화한 경우. 이행 도구는 가장 최근 정책 버전만 옮긴다.
  const latest = await prisma.policyRelease.findFirst({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  if (latest?.id !== releaseId) return false;
  await runCurrentPolicyMigration(prisma, { releaseId, apply: true });
  return true;
}

/**
 * 릴리스 경로의 현재 운영 정책을 현재 정책(ADR-0018)에 한 번 옮긴다(#497).
 * `apply`가 없으면 옮길 규정과 뺄 규정만 돌려준다. 운영에서는 `runCurrentPolicyMigration`으로 부른다.
 * 절차는 docs/architecture/current-policy-migration.md를 따른다.
 */
export async function migrateCurrentPolicy(
  db: Prisma.TransactionClient,
  { releaseId, apply = false }: { releaseId?: string; apply?: boolean }
) {
  const release = await db.policyRelease.findFirst({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: {
      medications: true,
      regulations: { include: { regulationVersion: true } },
    },
  });
  if (!release) throw new Error("적재한 정책 버전이 없습니다.");
  if (releaseId !== undefined && releaseId !== release.id) {
    throw new Error(
      `${releaseId}는 가장 최근 정책 버전이 아닙니다(지금은 ${release.id}). 다시 확인하세요.`
    );
  }
  if (apply && releaseId === undefined) {
    throw new Error("적재하려면 확인한 정책 버전 ID를 지정하세요.");
  }

  // 릴리스 경로의 판정과 같은 기준: 검토일에 효력이 있는 규정만 현재 정책이다.
  const all = release.regulations
    .map((row) => row.regulationVersion)
    .sort((a, b) => a.regulationId.localeCompare(b.regulationId));
  const included = all.filter((r) =>
    isRegulationEffective(r, release.reviewedOn)
  );
  const summary = (r: (typeof all)[number]) => ({
    regulationId: r.regulationId,
    countryCode: r.countryCode,
    direction: r.direction,
    effectiveFrom: toUtcDate(r.effectiveFrom),
    effectiveTo: r.effectiveTo && toUtcDate(r.effectiveTo),
  });
  const plan = {
    releaseId: release.id,
    policyCommitSha: release.policyCommitSha,
    reviewedOn: toUtcDate(release.reviewedOn),
    medicationCount: release.medications.length,
    included: included.map(summary),
    excluded: all.filter((r) => !included.includes(r)).map(summary),
  };
  if (!apply) return plan;

  if (await db.currentPolicyState.findUnique({ where: { id: 1 } })) {
    throw new Error("현재 정책을 이미 적재했습니다. 덮어쓰지 않습니다.");
  }
  await db.currentPolicyState.create({
    data: { id: 1, reviewedOn: release.reviewedOn },
  });

  const byCountry = (json: Prisma.JsonValue) =>
    (json ?? {}) as Record<string, Prisma.InputJsonValue>;
  const coverage = byCountry(release.coverageJson);
  const classifications = byCountry(release.classificationJson);
  const links = byCountry(release.ingredientLinkJson);
  const countryCodes = new Set(
    [coverage, classifications, links].flatMap((map) => Object.keys(map))
  );
  await db.currentCountryPolicy.createMany({
    data: [...countryCodes].map((countryCode) => ({
      countryCode,
      coverageJson: coverage[countryCode] ?? {},
      classificationJson: optionalJson(classifications[countryCode]),
      ingredientLinkJson: optionalJson(links[countryCode]),
    })),
  });

  const groups = new Map<string, string[]>();
  for (const { ingredientGroupName: name, ...r } of included) {
    if (name === null) continue;
    const ingredients = storedTargetIngredients
      .parse(r.targetIngredientsJson)
      .sort();
    const known = groups.get(name);
    if (known && !isDeepStrictEqual(known, ingredients)) {
      throw new Error(`성분군 ${name}의 성분이 규정마다 다릅니다.`);
    }
    groups.set(name, ingredients);
  }
  await db.currentIngredientGroup.createMany({
    data: [...groups].map(([name, ingredientsJson]) => ({
      name,
      ingredientsJson,
    })),
  });
  // 같은 규정 ID가 두 번이면 기본 키 충돌로 전부 되돌아간다.
  await db.currentRegulation.createMany({
    data: included.map((r) => ({
      regulationId: r.regulationId,
      countryCode: r.countryCode,
      direction: r.direction,
      targetType: r.targetType,
      targetMedicationClass: r.targetMedicationClass,
      targetDestinationClass: r.targetDestinationClass,
      ingredientGroupName: r.ingredientGroupName,
      targetIngredientsJson: r.targetIngredientsJson as Prisma.InputJsonValue,
      ruleType: r.ruleType,
      parameters: r.parameters as Prisma.InputJsonValue,
      nextActions: optionalJson(r.nextActions),
      evidenceJson: r.evidenceJson as Prisma.InputJsonValue,
    })),
  });
  await db.currentMedication.createMany({
    data: release.medications.map(({ medicationId, medicationVersionId }) => ({
      medicationId,
      medicationVersionId,
    })),
  });
  return plan;
}
