import { execFile } from "node:child_process";
import { createHash, randomInt, randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import request from "supertest";
import type { z } from "zod";
import { readConfig } from "../../src/config/env.js";
import {
  assessmentRequest,
  assessmentResult,
} from "../../src/dto/assessment.dto.js";
import { composeApp } from "../../src/loaders/compose-app.js";
import { migrateCurrentPolicy } from "../../src/repositories/current-policy-migration.js";
import { storePolicyRelease } from "../../src/repositories/policy-release.js";
import type {
  Prisma,
  PrismaClient,
} from "../../src/generated/prisma/client.js";
import { createPrisma } from "../../src/repositories/prisma.js";
import {
  parsePolicyFiles,
  readPolicyFilesAtCommit,
} from "../../src/loaders/policy-release/policy-files.js";

/**
 * 정책 원본 MySQL 통합 테스트 도구(#206).
 *
 * 저장소 작업 트리의 `data/policies/`(규정·출처·성분군·검토일)에 테스트가 정한 검토 품목을 더해
 * 임시 Git 저장소에 커밋하고, 그 커밋을 정책 버전으로 적재해 현재 정책으로 옮긴 뒤 앱을 조립한다.
 * 저장소의 검토 품목 파일은 실제 식약처 카탈로그 적재본을 가리키므로 넣지 않는다.
 * 테스트 품목은 매번 새 가상 카탈로그 적재본과 품목기준코드로 만들어 다른 테스트와 겹치지 않는다.
 *
 * ```ts
 * const policy = await loadRepositoryPolicy(databaseUrl, { medications: { meth: { … } } });
 * const result = await policy.assess({ destination: "JP", medications: [{ medicationId: policy.medicationId("meth") }] });
 * await policy.close();
 * ```
 */

export const testDatabaseUrl = process.env.TEST_DATABASE_URL;

/** 현재 정책 테이블을 비운다. 시험 DB 전용이다. */
export async function clearCurrentPolicy(db: Prisma.TransactionClient) {
  await db.currentRegulation.deleteMany();
  await db.currentIngredientGroup.deleteMany();
  await db.currentMedication.deleteMany();
  await db.currentCountryPolicy.deleteMany();
  await db.currentPolicyState.deleteMany();
}

/** 가장 최근에 적재한 정책 버전으로 시험 DB의 현재 정책을 바꾼다. */
export async function replaceCurrentPolicy(
  prisma: PrismaClient,
  releaseId: string
) {
  await prisma.$transaction(
    async (db) => {
      await clearCurrentPolicy(db);
      await migrateCurrentPolicy(db, { releaseId, apply: true });
    },
    { timeout: 120_000 }
  );
}

/** 검토 품목 파일(`medications/<품목기준코드>.json`) 내용. 카탈로그 해시와 상품명은 도구가 채운다. */
export type TestMedication = Record<string, unknown> & {
  medicationClass: "OTC" | "PRESCRIPTION";
  ingredients: Record<string, unknown>[];
  productName?: string;
};

export interface RepositoryPolicyOptions {
  /** 테스트에서 부를 이름 → 검토 품목 */
  medications: Record<string, TestMedication>;
  /** `data/policies/` 기준 경로 → 내용. 저장소 파일을 덮어쓰거나 더한다(내용이 null이면 뺀다). */
  files?: Record<string, string | null>;
}

const repositoryPolicyRoot = join(
  import.meta.dirname,
  "../../../data/policies"
);
const run = promisify(execFile);
const json = (value: unknown) => JSON.stringify(value, null, 2);

/** 저장소 작업 트리의 정책 원본 JSON 파일(`data/policies/` 기준 경로 → 내용). */
export async function readRepositoryPolicyFiles() {
  const files = new Map<string, string>();
  const entries = await readdir(repositoryPolicyRoot, {
    recursive: true,
    withFileTypes: true,
  });
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(
      relative(repositoryPolicyRoot, path).split("\\").join("/"),
      await readFile(path, "utf8")
    );
  }
  return files;
}

/**
 * 파일을 임시 Git 저장소의 `data/policies/`에 커밋하고, 그 커밋에서 다시 읽는다.
 * 같은 내용을 같은 초에 커밋하면 커밋 SHA가 같으므로, 따로 적재할 커밋은 메시지를 다르게 준다.
 */
export async function commitPolicyFiles(
  files: ReadonlyMap<string, string>,
  message = "policy"
) {
  const repo = await mkdtemp(join(await realpath(tmpdir()), "yakgwa-policy-"));
  const git = (...args: string[]) =>
    run(
      "git",
      [
        "-c",
        "user.name=yakgwa-test",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: repo }
    );
  try {
    await git("init", "-q");
    for (const [path, contents] of files) {
      const target = join(repo, "data/policies", path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, contents);
    }
    await git("add", ".");
    await git("commit", "-q", "-m", message);
    return await readPolicyFilesAtCommit(repo, "HEAD");
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
}

/** 시험 DB의 현재 정책으로 판정 API를 부르는 앱을 조립한다. */
export function composePolicyApp(databaseUrl: string) {
  const { app, close } = composeApp(
    readConfig({
      DATABASE_URL: databaseUrl,
      AI_SERVICE_URL: "http://127.0.0.1:8000",
      AI_INTERNAL_TOKEN: "test-token",
      ASSESSMENT_SESSION_SECRET: "integration-session-secret".repeat(2),
    })
  );
  return {
    app,
    /** `POST /api/assessments`를 부르고 응답을 판정 응답 DTO로 파싱한다. */
    async assess(body: z.input<typeof assessmentRequest>) {
      const response = await request(app)
        .post("/api/assessments")
        .send(body)
        .expect(200);
      return assessmentResult.parse(response.body);
    },
    close,
  };
}

/** 저장소 정책 원본 + 테스트 품목을 적재해 현재 정책으로 옮기고, 판정 API를 부르는 앱을 조립한다. */
export async function loadRepositoryPolicy(
  databaseUrl: string,
  { medications, files: overrides = {} }: RepositoryPolicyOptions
) {
  const prisma = createPrisma(databaseUrl);
  try {
    const key = randomUUID();
    const catalogSha256 = createHash("sha256").update(key).digest("hex");
    const catalog = await prisma.catalogImport.create({
      data: {
        sourceLocation: key,
        sourceSha256: catalogSha256,
        importedAt: new Date("2026-12-04"),
        provider: "통합 테스트",
      },
    });

    const files = new Map(
      [...(await readRepositoryPolicyFiles())].filter(
        ([path]) => !path.startsWith("medications/")
      )
    );
    const medicationIds = new Map<string, string>();
    const itemCodes = new Map<string, string>();
    for (const [name, medication] of Object.entries(medications)) {
      const itemCode = String(randomInt(100_000_000, 1_000_000_000));
      const productName = medication.productName ?? `${name} ${key}`;
      const { id } = await prisma.medication.create({ data: { itemCode } });
      await prisma.catalogEntry.create({
        data: {
          catalogImportId: catalog.id,
          medicationId: id,
          itemCode,
          productName,
        },
      });
      medicationIds.set(name, id);
      itemCodes.set(name, itemCode);
      files.set(
        `medications/${itemCode}.json`,
        json({ catalogSha256, dosageForm: "정제", ...medication, productName })
      );
    }
    for (const [path, contents] of Object.entries(overrides)) {
      if (contents === null) files.delete(path);
      else files.set(path, contents);
    }

    const { commitSha, files: committed } = await commitPolicyFiles(files);
    const environment = key;
    const release = await storePolicyRelease(prisma, {
      commitSha,
      policy: parsePolicyFiles(committed),
      environment,
    });
    await replaceCurrentPolicy(prisma, release.id);
    const policyApp = composePolicyApp(databaseUrl);

    return {
      ...policyApp,
      release,
      commitSha,
      environment,
      /** 적재한 커밋의 정책 원본(`data/policies/` 기준 경로 → 내용) */
      files: committed,
      /** 테스트 품목 이름의 의약품 ID */
      medicationId(name: string) {
        const id = medicationIds.get(name);
        if (!id) throw new Error(`테스트 품목 ${name}이 없음`);
        return id;
      },
      /** 테스트 품목 이름의 품목기준코드(정책 원본 `medications/<코드>.json`) */
      itemCode(name: string) {
        const code = itemCodes.get(name);
        if (!code) throw new Error(`테스트 품목 ${name}이 없음`);
        return code;
      },
      async close() {
        await policyApp.close();
        await prisma.$disconnect();
      },
    };
  } catch (error) {
    await prisma.$disconnect();
    throw error;
  }
}
