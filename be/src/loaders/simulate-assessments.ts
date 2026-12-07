import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { readPolicyFilesFromDirectory } from "./policy-release/policy-files.js";
import { simulatePolicyFiles } from "./policy-release/policy-simulation.js";

// 격리 판정 실행(#323). MySQL 없이 정책 원본 폴더와 대표 입력으로 BE 판단 엔진을 돌리고 결과를
// JSON 한 줄로 표준 출력에 낸다: { ok: true, results } 또는 { ok: false, errors }(정책 원본 검증 실패).
// DB·네트워크·환경 변수를 쓰지 않는다. AI의 RepoRunner가 네트워크 없는 샌드박스에서 부른다.
//   tsx src/loaders/simulate-assessments.ts --policies <data/policies 폴더> --fixtures <대표 입력 JSON> [--commit <이름>]
const { values } = parseArgs({
  options: {
    policies: { type: "string" },
    fixtures: { type: "string" },
    commit: { type: "string", default: "policy-files" },
  },
});
if (!values.policies || !values.fixtures) {
  throw new Error("--policies와 --fixtures를 지정하세요.");
}
const fixtures: unknown = JSON.parse(await readFile(values.fixtures, "utf8"));
if (!Array.isArray(fixtures)) {
  throw new Error("대표 입력은 JSON 배열이어야 합니다.");
}
const files = await readPolicyFilesFromDirectory(values.policies);
process.stdout.write(
  JSON.stringify(simulatePolicyFiles(files, fixtures, values.commit)) + "\n"
);
