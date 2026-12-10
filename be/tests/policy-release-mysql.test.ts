import { readCurrentPolicy } from "../src/repositories/current-policy.js";
import { replaceCurrentPolicy } from "./support/policy-mysql.js";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import request from "supertest";
import { expect, test } from "vitest";
import { readConfig } from "../src/config/env.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { composeApp } from "../src/loaders/compose-app.js";
import { parsePolicyFiles } from "../src/loaders/policy-release/policy-files.js";
import { storePolicyRelease } from "../src/repositories/policy-release.js";
import { withTestPrisma } from "./support/mysql.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const json = (value: unknown) => JSON.stringify(value);
const commit = () => randomBytes(20).toString("hex");

/** 테스트마다 겹치지 않는 가상 카탈로그 품목 둘과 그 정책 원본 파일을 만든다. */
async function catalogAndFiles(prisma: PrismaClient) {
  const key = randomUUID();
  const catalogSha256 = createHash("sha256").update(key).digest("hex");
  const itemCodes = [0, 1].map(() =>
    String(randomInt(100_000_000, 1_000_000_000))
  );
  const catalog = await prisma.catalogImport.create({
    data: {
      sourceLocation: key,
      sourceSha256: catalogSha256,
      importedAt: new Date("2026-12-04"),
      provider: "통합 테스트",
    },
  });
  for (const itemCode of itemCodes) {
    const medication = await prisma.medication.create({ data: { itemCode } });
    await prisma.catalogEntry.create({
      data: {
        catalogImportId: catalog.id,
        medicationId: medication.id,
        itemCode,
        productName: `${key} 원본 ${itemCode}`,
      },
    });
  }
  const [inn, otherInn, groupInn] = ["a", "b", "c"].map((n) => `${key}-${n}`);
  const medication = (itemCode: string, whoInn: string) =>
    json({
      catalogSha256,
      productName: `${key} 검토 ${itemCode}`,
      dosageForm: "정제",
      medicationClass: "OTC",
      ingredients: [
        {
          whoInn,
          amount: "30",
          amountUnit: "mg",
          basisQuantity: "1",
          basisUnit: "tablet",
        },
      ],
    });
  const files = new Map([
    [
      "release.json",
      json({
        reviewedOn: "2026-12-04",
        coverage: {
          JP: {
            CUSTOMS: "PARTIAL",
            PHARMACEUTICAL: "REVIEWED",
            CONTROLLED_SUBSTANCE: "REVIEWED",
          },
        },
      }),
    ],
    [`medications/${itemCodes[0]}.json`, medication(itemCodes[0], inn)],
    [`medications/${itemCodes[1]}.json`, medication(itemCodes[1], otherInn)],
    [
      `sources/${key}.json`,
      json({
        authority: "가상 출처",
        url: `https://example.test/${key}`,
        snapshot: {
          sha256: catalogSha256,
          capturedAt: "2026-12-04T00:00:00.000Z",
          location: `snapshots/${key}.html`,
        },
      }),
    ],
    [`ingredient-groups/${key}.json`, json({ ingredients: [otherInn] })],
    [
      `regulations/JP/${key}-direct.json`,
      json({
        direction: "IMPORT",
        effectiveFrom: "2026-01-01",
        target: { type: "INGREDIENTS", ingredients: [inn] },
        ruleType: "prohibited",
        parameters: {},
        evidence: [{ sourceId: key, locator: "제1조" }],
      }),
    ],
    [
      `regulations/JP/${key}-group.json`,
      json({
        direction: "IMPORT",
        effectiveFrom: "2026-01-01",
        target: { type: "INGREDIENTS", ingredientGroup: key },
        ruleType: "approval_required",
        parameters: {},
        evidence: [{ sourceId: key, locator: "제2조" }],
      }),
    ],
  ]);
  return { key, catalogSha256, itemCodes, groupInn, otherInn, files };
}

async function counts(prisma: PrismaClient, key: string, itemCodes: string[]) {
  const medications = { medication: { itemCode: { in: itemCodes } } };
  return {
    medicationVersions: await prisma.medicationVersion.count({
      where: medications,
    }),
    regulationVersions: await prisma.regulationVersion.count({
      where: { regulationId: { startsWith: key } },
    }),
    sourceDocuments: await prisma.sourceDocument.count({ where: { id: key } }),
    releases: await prisma.policyRelease.count({
      where: { medications: { some: { medicationVersion: medications } } },
    }),
  };
}

test.skipIf(!databaseUrl)(
  "정책 원본을 적재해 현재 정책으로 옮기면 상태 확인과 검색·판정이 같은 정책을 쓴다",
  async () => {
    await withTestPrisma(async (prisma) => {
      const { key, itemCodes, files } = await catalogAndFiles(prisma);
      const commitSha = commit();
      const environment = randomUUID();
      const release = await storePolicyRelease(prisma, {
        commitSha,
        policy: parsePolicyFiles(files),
        environment,
      });
      expect(release.policyCommitSha).toBe(commitSha);
      expect(
        await prisma.policyRelease.findUniqueOrThrow({
          where: { id: release.id },
          select: { creationPath: true },
        })
      ).toEqual({ creationPath: "INITIAL_SEED" });
      await replaceCurrentPolicy(prisma, release.id);
      const { stateHash } = (await prisma.$transaction(readCurrentPolicy))!;

      const { app, close } = composeApp(
        readConfig({
          DATABASE_URL: databaseUrl,
          AI_SERVICE_URL: "http://127.0.0.1:8000",
          AI_INTERNAL_TOKEN: "test-token",
          ASSESSMENT_SESSION_SECRET: "integration-session-secret".repeat(2),
        })
      );
      try {
        await request(app)
          .get("/internal/health/policy-release")
          .set("x-internal-token", "test-token")
          .expect(200, {
            status: "ready",
            releaseId: stateHash,
            policyCommitSha: stateHash,
          });
        const search = await request(app)
          .get("/api/medications")
          .query({ q: `${key} 검토` })
          .expect(200);
        expect(
          search.body.medications.map(
            (m: { productName: string }) => m.productName
          )
        ).toEqual(itemCodes.map((code) => `${key} 검토 ${code}`).sort());
        const first = search.body.medications.find(
          (m: { productName: string }) => m.productName.endsWith(itemCodes[0])
        );
        const assessment = await request(app)
          .post("/api/assessments")
          .send({
            destination: "JP",
            medications: [{ medicationId: first.medicationId }],
          })
          .expect(200);
        expect(assessment.body).toMatchObject({
          policyVersion: stateHash,
          medications: [
            {
              status: "PROHIBITED",
              rules: [
                {
                  evidence: [
                    { url: `https://example.test/${key}`, locator: "제1조" },
                  ],
                },
              ],
            },
          ],
          coverage: {
            complete: false,
            areas: [
              { area: "CUSTOMS", status: "PARTIAL" },
              { area: "PHARMACEUTICAL", status: "REVIEWED", limitation: null },
              {
                area: "CONTROLLED_SUBSTANCE",
                status: "REVIEWED",
                limitation: null,
              },
            ],
          },
        });
        expect(assessment.body.coverage.areas[0].limitation).toEqual(
          expect.any(String)
        );
      } finally {
        await close();
      }
    });
  }
);

test.skipIf(!databaseUrl)(
  "같은 커밋은 행을 늘리지 않고, 바뀐 항목만 새 버전 행을 만든다",
  async () => {
    await withTestPrisma(async (prisma) => {
      const { key, itemCodes, groupInn, files } = await catalogAndFiles(prisma);
      const environment = randomUUID();
      const firstCommit = commit();
      const first = await storePolicyRelease(prisma, {
        commitSha: firstCommit,
        policy: parsePolicyFiles(files),
        environment,
      });
      const loaded = await counts(prisma, key, itemCodes);
      expect(loaded).toEqual({
        medicationVersions: 2,
        regulationVersions: 2,
        sourceDocuments: 1,
        releases: 1,
      });

      const again = await storePolicyRelease(prisma, {
        commitSha: firstCommit,
        policy: parsePolicyFiles(files),
        environment,
      });
      expect(again.id).toBe(first.id);
      expect(await counts(prisma, key, itemCodes)).toEqual(loaded);

      const changed = new Map(files);
      const path = `medications/${itemCodes[0]}.json`;
      changed.set(
        path,
        json({ ...JSON.parse(files.get(path)!), productName: `${key} 개정` })
      );
      changed.set(
        `ingredient-groups/${key}.json`,
        json({
          ingredients: [
            ...JSON.parse(files.get(`ingredient-groups/${key}.json`)!)
              .ingredients,
            groupInn,
          ],
        })
      );
      changed.set(
        "release.json",
        json({
          ...JSON.parse(files.get("release.json")!),
          coverage: {
            JP: {
              CUSTOMS: "REVIEWED",
              PHARMACEUTICAL: "STALE",
              CONTROLLED_SUBSTANCE: "REVIEWED",
            },
          },
        })
      );
      const second = await storePolicyRelease(prisma, {
        commitSha: commit(),
        policy: parsePolicyFiles(changed),
        environment,
      });
      expect(await counts(prisma, key, itemCodes)).toEqual({
        medicationVersions: 3,
        regulationVersions: 3,
        sourceDocuments: 1,
        releases: 2,
      });

      const linked = async (releaseId: string) => {
        const release = await prisma.policyRelease.findUniqueOrThrow({
          where: { id: releaseId },
          include: {
            medications: { include: { medicationVersion: true } },
            regulations: { include: { regulationVersion: true } },
          },
        });
        return {
          medications: new Map(
            release.medications.map((m) => [
              m.medicationVersion.productName,
              m.medicationVersionId,
            ])
          ),
          regulations: new Map(
            release.regulations.map((r) => [
              r.regulationVersion.regulationId,
              r.regulationVersion,
            ])
          ),
        };
      };
      const before = await linked(first.id);
      const after = await linked(second.id);
      // coverage는 정책 버전마다 적재해, 다음 버전이 바꿔도 이전 버전의 값이 그대로 재현된다.
      const coverageOf = async (policyReleaseId: string) => {
        const { coverageJson } = await prisma.policyRelease.findUniqueOrThrow({
          where: { id: policyReleaseId },
          select: { coverageJson: true },
        });
        return Object.fromEntries(
          Object.entries(
            coverageJson as Record<string, Record<string, string>>
          ).flatMap(([countryCode, areas]) =>
            Object.entries(areas).map(([area, status]) => [
              `${countryCode}:${area}`,
              status,
            ])
          )
        );
      };
      expect(await coverageOf(first.id)).toEqual({
        "JP:CUSTOMS": "PARTIAL",
        "JP:PHARMACEUTICAL": "REVIEWED",
        "JP:CONTROLLED_SUBSTANCE": "REVIEWED",
      });
      expect(await coverageOf(second.id)).toEqual({
        "JP:CUSTOMS": "REVIEWED",
        "JP:PHARMACEUTICAL": "STALE",
        "JP:CONTROLLED_SUBSTANCE": "REVIEWED",
      });
      const unchangedName = `${key} 검토 ${itemCodes[1]}`;
      expect(after.medications.get(unchangedName)).toBe(
        before.medications.get(unchangedName)
      );
      expect(after.medications.get(`${key} 개정`)).toBeDefined();
      expect(after.regulations.get(`${key}-direct`)!.id).toBe(
        before.regulations.get(`${key}-direct`)!.id
      );
      const group = after.regulations.get(`${key}-group`)!;
      expect(group.id).not.toBe(before.regulations.get(`${key}-group`)!.id);
      expect(group.ingredientGroupName).toBe(key);
      expect(group.targetIngredientsJson).toContain(groupInn);
      const service = await prisma.serviceEnvironment.findUniqueOrThrow({
        where: { id: environment },
      });
      expect(service).toMatchObject({
        activeReleaseId: second.id,
        activationGeneration: 2,
      });
    });
  }
);

test.skipIf(!databaseUrl)(
  "원본 대조·참조·형식 검증에 실패하면 먼저 쓴 행까지 되돌리고 기존 활성 버전을 유지한다",
  async () => {
    await withTestPrisma(async (prisma) => {
      const { key, itemCodes, files } = await catalogAndFiles(prisma);
      const environment = randomUUID();
      const active = await storePolicyRelease(prisma, {
        commitSha: commit(),
        policy: parsePolicyFiles(files),
        environment,
      });
      const loaded = await counts(prisma, key, itemCodes);

      const otherKey = randomUUID();
      const mismatched = new Map(files);
      mismatched.set(
        `sources/${otherKey}.json`,
        files.get(`sources/${key}.json`)!
      );
      const path = `regulations/JP/${key}-direct.json`;
      const rule = JSON.parse(files.get(path)!);
      mismatched.set(
        path,
        json({ ...rule, evidence: [{ sourceId: otherKey, locator: "제3조" }] })
      );
      const medicationPath = `medications/${itemCodes[1]}.json`;
      mismatched.set(
        medicationPath,
        json({
          ...JSON.parse(files.get(medicationPath)!),
          catalogSha256: "f".repeat(64),
        })
      );
      const invalid = new Map(files);
      invalid.set("release.json", json({ reviewedOn: "어제" }));
      const unknownSource = new Map(files);
      unknownSource.set(
        path,
        json({ ...rule, evidence: [{ sourceId: "missing", locator: "제1조" }] })
      );

      for (const [changed, message] of [
        [mismatched, new RegExp(itemCodes[1])],
        [invalid, /release\.json/],
        [unknownSource, /출처 missing/],
      ] as const) {
        await expect(async () =>
          storePolicyRelease(prisma, {
            commitSha: commit(),
            policy: parsePolicyFiles(changed),
            environment,
          })
        ).rejects.toThrow(message);
        expect(await counts(prisma, key, itemCodes)).toEqual(loaded);
        expect(
          await prisma.sourceDocument.count({ where: { id: otherKey } })
        ).toBe(0);
        expect(
          await prisma.serviceEnvironment.findUniqueOrThrow({
            where: { id: environment },
          })
        ).toMatchObject({
          activeReleaseId: active.id,
          activationGeneration: 1,
        });
      }
    });
  }
);

test.skipIf(!databaseUrl)(
  "출처 URL과 스냅샷 위치를 고친 커밋은 적재되고 근거가 새 위치를 가리킨다",
  async () => {
    await withTestPrisma(async (prisma) => {
      const { key, files } = await catalogAndFiles(prisma);
      const environment = randomUUID();
      await storePolicyRelease(prisma, {
        commitSha: commit(),
        policy: parsePolicyFiles(files),
        environment,
      });
      const path = `sources/${key}.json`;
      const source = JSON.parse(files.get(path)!);
      const changed = new Map(files);
      changed.set(
        path,
        json({
          ...source,
          url: `https://example.test/${key}/fixed`,
          snapshot: {
            ...source.snapshot,
            location: `snapshots/${key}-v2.html`,
          },
        })
      );
      const release = await storePolicyRelease(prisma, {
        commitSha: commit(),
        policy: parsePolicyFiles(changed),
        environment,
      });
      const regulations = await prisma.regulationVersion.findMany({
        where: { releases: { some: { policyReleaseId: release.id } } },
        select: { evidenceJson: true },
      });
      const snapshotIds = regulations.flatMap(({ evidenceJson }) =>
        (evidenceJson as { sourceSnapshotId: string }[]).map(
          ({ sourceSnapshotId }) => sourceSnapshotId
        )
      );
      expect(snapshotIds).toHaveLength(2);
      const snapshots = await prisma.sourceSnapshot.findMany({
        where: { id: { in: snapshotIds } },
        include: { sourceDocument: true },
      });
      for (const sourceSnapshot of snapshots) {
        expect(sourceSnapshot.sourceLocation).toBe(`snapshots/${key}-v2.html`);
        expect(sourceSnapshot.sourceDocument.url).toBe(
          `https://example.test/${key}/fixed`
        );
      }
    });
  }
);

test.skipIf(!databaseUrl)(
  "근거의 인용문·위치·등급·번역을 규정 버전에 담고, 인용문이 바뀌면 새 규정 버전이 된다(#450)",
  async () => {
    await withTestPrisma(async (prisma) => {
      const { key, files, catalogSha256 } = await catalogAndFiles(prisma);
      const path = `regulations/JP/${key}-direct.json`;
      const rule = JSON.parse(files.get(path)!);
      const quoted = (quote: string) => {
        const changed = new Map(files);
        changed.set(
          path,
          json({
            ...rule,
            evidence: [
              {
                sourceId: key,
                locator: "제1조",
                quote,
                quoteLocation: { file: "laws/a.md", lineStart: 1 },
                grade: "law",
                translation: "번역",
                quoteVerification: { verified: true, foundLine: 1 },
              },
            ],
          })
        );
        return changed;
      };
      const store = async (quote: string) =>
        storePolicyRelease(prisma, {
          commitSha: commit(),
          policy: parsePolicyFiles(quoted(quote), {
            snapshotText: (sha256) =>
              sha256 === catalogSha256
                ? "원문 첫 문장\n원문 둘째 문장"
                : undefined,
          }),
          environment: randomUUID(),
        });
      await store("원문 첫 문장");
      await store("원문 둘째 문장");
      const versions = await prisma.regulationVersion.findMany({
        where: { regulationId: `${key}-direct` },
        select: { evidenceJson: true },
      });
      expect(versions).toHaveLength(2);
      expect(versions.map(({ evidenceJson }) => evidenceJson)).toContainEqual([
        expect.objectContaining({
          sourceId: key,
          quote: "원문 첫 문장",
          quoteLocation: { file: "laws/a.md", lineStart: 1 },
          grade: "law",
          translation: "번역",
          quoteVerification: { verified: true, foundLine: 1 },
        }),
      ]);
    });
  }
);
