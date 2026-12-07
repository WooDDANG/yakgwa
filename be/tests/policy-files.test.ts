import { execFile } from "node:child_process";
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
import { expect, test } from "vitest";
import {
  parsePolicyFiles,
  readPolicyFilesAtCommit,
} from "../src/loaders/policy-release/policy-files.js";

const run = promisify(execFile);
const json = (value: unknown) => JSON.stringify(value, null, 2);

const validFiles = () =>
  new Map([
    ["release.json", json({ reviewedOn: "2026-12-04" })],
    [
      "medications/202106092.json",
      json({
        catalogSha256: "a".repeat(64),
        productName: "가상 해열제정",
        medicationClass: "OTC",
        maxDaily: { quantity: "8", unit: "tablet" },
        ingredients: [
          {
            whoInn: "paracetamol",
            amount: "500",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
          },
        ],
      }),
    ],
    [
      "sources/jp-mhlw.json",
      json({
        authority: "가상 기관",
        url: "https://example.test/jp",
        snapshot: {
          sha256: "b".repeat(64),
          capturedAt: "2026-12-04T00:00:00.000Z",
          location: "snapshots/jp-mhlw.html",
        },
      }),
    ],
    ["ingredient-groups/stimulants.json", json({ ingredients: ["x", "y"] })],
    [
      "regulations/JP/stimulants.json",
      json({
        direction: "IMPORT",
        effectiveFrom: "2026-01-01",
        target: { type: "INGREDIENTS", ingredientGroup: "stimulants" },
        ruleType: "prohibited",
        parameters: {},
        evidence: [{ sourceId: "jp-mhlw", locator: "제1조" }],
      }),
    ],
  ]);

test("항목별 정책 파일을 파일 이름을 안정 ID로 삼아 읽는다", () => {
  const policy = parsePolicyFiles(validFiles());
  expect(policy.reviewedOn).toBe("2026-12-04");
  expect(policy.medications).toMatchObject([
    { itemCode: "202106092", productName: "가상 해열제정" },
  ]);
  expect(policy.sources).toMatchObject([{ id: "jp-mhlw" }]);
  expect(policy.regulations).toMatchObject([
    {
      id: "stimulants",
      countryCode: "JP",
      targetIngredients: ["x", "y"],
      ingredientGroupName: "stimulants",
    },
  ]);
});

test("근거가 판단 보류를 가리키는 규정은 requires_review로 적재한다", () => {
  const files = validFiles();
  const path = "regulations/JP/stimulants.json";
  files.set(
    path,
    json({ ...JSON.parse(files.get(path)!), ruleType: "requires_review" })
  );
  expect(parsePolicyFiles(files).regulations).toMatchObject([
    { id: "stimulants", ruleType: "requires_review" },
  ]);
});

test("규정은 판정 상태별 다음 행동을 선택 필드로 둔다", () => {
  const files = validFiles();
  const path = "regulations/JP/stimulants.json";
  const regulation = JSON.parse(files.get(path)!);
  expect(parsePolicyFiles(files).regulations[0].nextActions).toBeUndefined();

  files.set(
    path,
    json({ ...regulation, nextActions: { PROHIBITED: "가져가지 마세요." } })
  );
  expect(parsePolicyFiles(files).regulations).toMatchObject([
    { id: "stimulants", nextActions: { PROHIBITED: "가져가지 마세요." } },
  ]);

  for (const nextActions of [
    { BANNED: "가져가지 마세요." },
    { PROHIBITED: " " },
    { PROHIBITED: 1 },
    "가져가지 마세요.",
  ]) {
    files.set(path, json({ ...regulation, nextActions }));
    expect(() => parsePolicyFiles(files)).toThrow(
      /regulations\/JP\/stimulants\.json: nextActions/
    );
  }
});

test("검토 품목은 나라별 목적지 분류를 선택 필드로 두고, 정의되지 않은 값이면 적재가 실패한다", () => {
  const files = validFiles();
  const path = "medications/202106092.json";
  const medication = JSON.parse(files.get(path)!);
  // 적지 않은 품목은 내용 해시가 바뀌지 않도록 필드 자체가 없다.
  expect(
    parsePolicyFiles(files).medications[0].destinationClasses
  ).toBeUndefined();

  files.set(
    path,
    json({
      ...medication,
      destinationClasses: { JP: "PRESCRIPTION_CATEGORY" },
    })
  );
  expect(parsePolicyFiles(files).medications[0].destinationClasses).toEqual({
    JP: "PRESCRIPTION_CATEGORY",
  });

  for (const destinationClasses of [
    { JP: "PRESCRIPTION" },
    // 검토하지 않은 품목은 값을 적지 않는다.
    { JP: "UNREVIEWED" },
    { jp: "OTHER" },
  ]) {
    files.set(path, json({ ...medication, destinationClasses }));
    expect(() => parsePolicyFiles(files)).toThrow(
      /medications\/202106092\.json: destinationClasses/
    );
  }
});

test("규정 대상으로 목적지 분류(처방약 범주 / 그 외 / 검토 안 됨)를 지정한다", () => {
  const files = validFiles();
  const path = "regulations/JP/stimulants.json";
  const regulation = JSON.parse(files.get(path)!);
  for (const destinationClass of [
    "PRESCRIPTION_CATEGORY",
    "OTHER",
    "UNREVIEWED",
  ]) {
    files.set(
      path,
      json({
        ...regulation,
        target: { type: "DESTINATION_CLASS", destinationClass },
      })
    );
    expect(parsePolicyFiles(files).regulations).toMatchObject([
      {
        id: "stimulants",
        targetType: "DESTINATION_CLASS",
        targetDestinationClass: destinationClass,
        targetMedicationClass: null,
        targetIngredients: [],
      },
    ]);
  }

  files.set(
    path,
    json({
      ...regulation,
      target: { type: "DESTINATION_CLASS", destinationClass: "OTC" },
    })
  );
  expect(() => parsePolicyFiles(files)).toThrow(
    /regulations\/JP\/stimulants\.json: target/
  );
});

test("함유 비율 기준(concentration_limit)은 판단 엔진과 같은 파라미터 스키마로 검증한다", () => {
  const files = validFiles();
  const path = "regulations/JP/stimulants.json";
  const regulation = JSON.parse(files.get(path)!);
  const withParameters = (parameters: unknown) =>
    files.set(
      path,
      json({ ...regulation, ruleType: "concentration_limit", parameters })
    );

  withParameters({ maximum: 10, onExceed: "APPROVAL_REQUIRED" });
  expect(parsePolicyFiles(files).regulations).toMatchObject([
    {
      ruleType: "concentration_limit",
      parameters: { maximum: 10, onExceed: "APPROVAL_REQUIRED" },
    },
  ]);

  for (const parameters of [
    {},
    { maximum: 10 },
    { maximum: -1, onExceed: "APPROVAL_REQUIRED" },
    { maximum: 101, onExceed: "APPROVAL_REQUIRED" },
    { maximum: 10, onExceed: "UNKNOWN" },
    { maximum: 10, onExceed: "APPROVAL_REQUIRED", unit: "%" },
  ]) {
    withParameters(parameters);
    expect(() => parsePolicyFiles(files)).toThrow(
      /parameters가 concentration_limit 형식과 맞지 않음/
    );
  }
});

test("정책 버전의 검토일 파일에 나라·규제 영역별 coverage를 둔다", () => {
  const files = validFiles();
  // 적지 않으면 어느 나라도 검토하지 않은 것이다.
  expect(parsePolicyFiles(files).coverage).toEqual({});

  const japan = {
    CUSTOMS: "PARTIAL",
    PHARMACEUTICAL: "REVIEWED",
    CONTROLLED_SUBSTANCE: "STALE",
  };
  files.set(
    "release.json",
    json({ reviewedOn: "2026-12-04", coverage: { JP: japan } })
  );
  expect(parsePolicyFiles(files).coverage).toEqual({ JP: japan });

  for (const coverage of [
    { JP: { ...japan, CUSTOMS: "ALLOWED" } },
    // 세 영역을 모두 적어야 한다.
    { JP: { CUSTOMS: "REVIEWED" } },
    { JP: { ...japan, QUARANTINE: "REVIEWED" } },
    { jp: japan },
  ]) {
    files.set("release.json", json({ reviewedOn: "2026-12-04", coverage }));
    expect(() => parsePolicyFiles(files)).toThrow(/release\.json: coverage/);
  }
});

test("저장소의 정책 원본은 일본 coverage를 보수적으로(검토 완료 없이) 둔다", async () => {
  const release = JSON.parse(
    await readFile(
      join(import.meta.dirname, "../../data/policies/release.json"),
      "utf8"
    )
  );
  // 사람 확인(#273) 전까지 일본은 어느 영역도 REVIEWED로 두지 않는다.
  expect(Object.values(release.coverage.JP)).not.toContain("REVIEWED");
});

test("규칙 유형이 받지 않는 적용 대상 유형이면 적재하지 않는다", () => {
  const files = validFiles();
  const path = "regulations/JP/stimulants.json";
  const regulation = JSON.parse(files.get(path)!);
  const quantityLimit = {
    ...regulation,
    ruleType: "quantity_limit",
    parameters: { maximum: "100", unit: "mg", onExceed: "APPROVAL_REQUIRED" },
  };

  files.set(path, json(quantityLimit));
  expect(parsePolicyFiles(files).regulations).toMatchObject([
    { ruleType: "quantity_limit", targetType: "INGREDIENTS" },
  ]);

  files.set(
    path,
    json({
      ...quantityLimit,
      target: { type: "MEDICATION_CLASS", medicationClass: "OTC" },
    })
  );
  expect(() => parsePolicyFiles(files)).toThrow(
    /target\.type MEDICATION_CLASS은 quantity_limit의 적용 대상 유형이 아님/
  );
});

test("저장소의 정책 원본은 형식 검증을 통과한다", async () => {
  const root = join(import.meta.dirname, "../../data/policies");
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = new Map<string, string>();
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(relative(root, path), await readFile(path, "utf8"));
  }
  expect(files.size).toBeGreaterThan(0);
  expect(() => parsePolicyFiles(files)).not.toThrow();
});

test("원문 스냅샷이 없는 참조 출처는 적재하지만 규정의 근거가 될 수 없다", () => {
  const reference = {
    authority: "가상 기관",
    url: "https://example.test/jp-faq",
    jurisdiction: "JP",
    kind: "HTML",
    language: "ja",
    snapshot: null,
  };
  const files = validFiles();
  files.set("sources/jp-faq.json", json(reference));
  expect(parsePolicyFiles(files).sources).toMatchObject([
    { id: "jp-faq", snapshot: null },
    { id: "jp-mhlw" },
  ]);

  files.set(
    "regulations/JP/stimulants.json",
    json({
      direction: "IMPORT",
      effectiveFrom: "2026-01-01",
      target: { type: "INGREDIENTS", ingredientGroup: "stimulants" },
      ruleType: "prohibited",
      parameters: {},
      evidence: [{ sourceId: "jp-faq", locator: "Q1" }],
    })
  );
  expect(() => parsePolicyFiles(files)).toThrow(
    "regulations/JP/stimulants.json: 출처 jp-faq는 원문 스냅샷이 없는 참조 출처라 근거가 될 수 없음"
  );
});

test("관할·형식·언어가 없는 예전 출처 파일도 읽는다(이미 적재한 커밋의 롤백)", () => {
  // validFiles()의 출처 파일은 #324 전 형식(기관·주소·스냅샷만)이다.
  expect(parsePolicyFiles(validFiles()).sources).toMatchObject([
    { id: "jp-mhlw", url: "https://example.test/jp" },
  ]);
});

test("형식 오류는 파일 경로와 필드 경로를 함께 알린다", () => {
  const files = validFiles();
  files.set(
    "medications/202106092.json",
    json({ ...JSON.parse(files.get("medications/202106092.json")!), x: 1 })
  );
  files.set("regulations/JP/broken.json", "{");
  expect(() => parsePolicyFiles(files)).toThrow(
    /medications\/202106092\.json[^\n]*x[\s\S]*regulations\/JP\/broken\.json/
  );
});

test.each([
  [
    "없는 출처",
    (files: Map<string, string>) => files.delete("sources/jp-mhlw.json"),
    /jp-mhlw/,
  ],
  [
    "없는 성분군",
    (files: Map<string, string>) =>
      files.delete("ingredient-groups/stimulants.json"),
    /stimulants/,
  ],
  [
    "모르는 규칙 유형",
    (files: Map<string, string>) => {
      const path = "regulations/JP/stimulants.json";
      const rule = JSON.parse(files.get(path)!);
      files.set(path, json({ ...rule, ruleType: "unknown_rule" }));
    },
    /unknown_rule/,
  ],
  [
    "규칙 유형에 맞지 않는 파라미터",
    (files: Map<string, string>) => {
      const path = "regulations/JP/stimulants.json";
      const rule = JSON.parse(files.get(path)!);
      files.set(path, json({ ...rule, ruleType: "quantity_limit" }));
    },
    /parameters/,
  ],
  [
    "정책 원본 밖의 파일",
    (files: Map<string, string>) => files.set("rules/jp.json", "{}"),
    /rules\/jp\.json/,
  ],
])("%s가 있으면 적재하지 않는다", (_name, change, message) => {
  const files = validFiles();
  change(files);
  expect(() => parsePolicyFiles(files)).toThrow(message);
});

test("작업 트리가 아니라 지정한 커밋의 정책 파일을 읽는다", async () => {
  const repo = await mkdtemp(join(await realpath(tmpdir()), "yakgwa-policy-"));
  const git = (...args: string[]) =>
    run(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args],
      {
        cwd: repo,
      }
    );
  try {
    await git("init", "-q");
    for (const [path, contents] of validFiles()) {
      const file = join(repo, "data/policies", path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, contents);
    }
    await writeFile(join(repo, "data/policies/.gitkeep"), "");
    await git("add", ".");
    await git("commit", "-q", "-m", "policy");
    const { stdout } = await git("rev-parse", "HEAD");
    await writeFile(
      join(repo, "data/policies/release.json"),
      json({ reviewedOn: "2030-01-01" })
    );

    const read = await readPolicyFilesAtCommit(repo, "HEAD");
    expect(read.commitSha).toBe(stdout.trim());
    expect(parsePolicyFiles(read.files).reviewedOn).toBe("2026-12-04");
    expect([...read.files.keys()]).not.toContain(".gitkeep");
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});
