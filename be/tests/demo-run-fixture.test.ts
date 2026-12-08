import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { expect, test } from "vitest";
import {
  demoHash,
  demoRuns,
  demoSources,
} from "../src/loaders/demo-run-fixture.js";
import { summarizeSourceChecks } from "../src/services/source-check-summary.js";

const schema = JSON.parse(
  readFileSync(
    join(resolve("..", "contracts"), "source-check-summary.schema.json"),
    "utf8"
  )
) as object;

/** DB의 출처 문서 스냅샷을 시드가 넣는 그대로 흉내 낸다(판 n의 확보 시각은 n이 클수록 늦다). */
const documents = demoSources.map((item) => ({
  id: item.id,
  authority: item.authority,
  url: item.url,
  snapshots: Array.from({ length: item.versions }, (_, index) => ({
    sha256: demoHash(item.id, index + 1),
    capturedAt: new Date(Date.UTC(2026, 10, 6 + index * 5)),
  })),
}));

const summarized = demoRuns.map((run) =>
  summarizeSourceChecks(run.sourceChecks, [], documents)
);

test("가상 실행의 점검 내역은 하네스 계약에 맞다", () => {
  const validate = new Ajv2020({
    strict: false,
    validateFormats: false,
  }).compile(schema);
  for (const run of demoRuns) {
    expect(validate(run.sourceChecks), JSON.stringify(validate.errors)).toBe(
      true
    );
  }
});

test("가상 실행의 실행 ID는 서로 다르고 UUID 모양이다", () => {
  const ids = demoRuns.map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(id).toMatch(/^[0-9a-f-]{36}$/);
});

test("가상 실행으로 화면이 보여 줄 모든 경우가 나온다", () => {
  const checks = summarized.flat();
  // 읽지 못한 출처가 없다
  expect(checks.every(({ status }) => status !== null)).toBe(true);
  expect(new Set(checks.map(({ status }) => status))).toEqual(
    new Set(["changed", "unchanged", "not_modified", "noise_only"])
  );
  const findings = checks.flatMap(({ findings }) => findings);
  expect(new Set(findings.map(({ kind }) => kind))).toEqual(
    new Set(["VALUE_CHANGED", "WORDING_ONLY", "NEEDS_REVIEW"])
  );
  expect(new Set(findings.map(({ applyMode }) => applyMode))).toEqual(
    new Set(["DATA", "CODE_REQUIRED", "CODE_PATCH", null])
  );
});

test("가상 실행의 버전 번호는 출처 안의 판 번호와 같다", () => {
  const [first] = summarized;
  expect(
    first!.map(({ sourceId, versionLabel }) => [sourceId, versionLabel])
  ).toEqual([
    ["mhlw-personal-import-ja", "v3 → v4"],
    ["jp-customs-faq-1805", "v1 → v2"],
    ["ncd-application-ja", "v5 → v6"],
    ["ncd-psychotropics-list", "v2 그대로"],
  ]);
  // 변경 없음 실행도 출처마다 버전이 있다
  expect(summarized[1]!.map(({ versionLabel }) => versionLabel)).toEqual([
    "v3 그대로",
    "v1 그대로",
    "v4 → v5",
  ]);
});

test("수정안이 있는 가상 실행은 변경 보고서를 수정안 쪽에만 둔다", () => {
  expect(
    demoRuns.map(({ result, proposal }) => [result, proposal !== null])
  ).toEqual([
    ["VALIDATED", true],
    ["NO_CHANGE", false],
    ["ESCALATED", false],
    ["VALIDATED", true],
  ]);
});
