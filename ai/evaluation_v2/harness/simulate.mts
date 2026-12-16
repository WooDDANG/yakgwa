// stdin: {"files": {경로: 내용}, "fixtures": [...]} -> stdout: simulatePolicyFiles 결과 JSON.
// DB 없이 be/의 판정 엔진만 쓴다(서비스 파일은 읽기만).
import { simulatePolicyFiles } from "../../../be/src/loaders/policy-release/policy-simulation.js";

let input = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) input += chunk;
const { files, fixtures } = JSON.parse(input);
const report = simulatePolicyFiles(
  new Map(Object.entries(files as Record<string, string>)),
  fixtures,
  "pilot"
);
// result(전체 판정 본문)는 크므로 verdict만 낸다
const slim =
  report.ok === false
    ? report
    : {
        ok: true,
        results: report.results.map((r) => ({
          fixtureId: r.fixtureId,
          verdict: r.verdict,
          error: "error" in r ? r.error : undefined,
        })),
      };
console.log(JSON.stringify(slim));
