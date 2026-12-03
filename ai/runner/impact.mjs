// 대표 입력들의 판정(Shadow Impact Diff의 한쪽). 엔진을 그대로 불러 판정만 JSON으로 낸다.
// 입력 목록은 하네스가 .harness/impact-cases.json에 넣는다(에이전트가 고칠 수 없다).
import { readFile } from "node:fs/promises";

const work = "/opt/runner/work";
const { decide } = await import(`${work}/be/src/policies/engine.ts`);
const cases = JSON.parse(
  await readFile(`${work}/.harness/impact-cases.json`, "utf8")
);

const policies = {};
const out = [];
for (const item of cases) {
  const country = item.input.country.toLowerCase();
  try {
    policies[country] ??= JSON.parse(
      await readFile(`${work}/data/policies/${country}.json`, "utf8")
    );
    const decision = decide(item.input, policies[country]);
    out.push({
      id: item.id,
      verdict: decision.verdict,
      rules: decision.results
        .filter((r) => r.triggered)
        .map((r) => ({ rule: r.ruleId, verdict: r.verdict, reason: r.reason })),
    });
  } catch (error) {
    out.push({ id: item.id, verdict: null, error: String(error) });
  }
}
process.stdout.write(JSON.stringify(out));
