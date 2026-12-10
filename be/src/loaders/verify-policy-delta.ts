import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { regulationDeltaV3 } from "../dto/regulation-delta-v3.dto.js";
import { canonicalJson } from "../entity/canonical-json.js";
import type { CurrentPolicySnapshot } from "../entity/current-policy.js";
import {
  applyPolicyDelta,
  assessCurrentPolicy,
} from "./current-policy-delta.js";

// 격리 검증(#500). 현재 정책 사본에 Delta 3.0.0을 적용해 판단 엔진으로 판정하고 JSON 한 줄을 낸다:
// { ok: true, changed: [{ medicationId, before, after }] } 또는 { ok: false, errors }.
// DB·네트워크·환경 변수를 쓰지 않는다. AI의 RepoRunner가 네트워크 없는 샌드박스에서 부른다.
//   tsx src/loaders/verify-policy-delta.ts --input <{ policy, delta } JSON>
const { values } = parseArgs({ options: { input: { type: "string" } } });
if (!values.input) throw new Error("--input을 지정하세요.");
const input = JSON.parse(await readFile(values.input, "utf8")) as {
  policy: CurrentPolicySnapshot;
  delta: unknown;
};

function verify() {
  const delta = regulationDeltaV3.safeParse(input.delta);
  if (!delta.success)
    return { ok: false, errors: ["Delta 3.0.0 계약에 맞지 않음"] };
  const applied = applyPolicyDelta(input.policy, delta.data);
  if (!applied.ok) return applied;
  const { jurisdiction } = delta.data;
  const before = assessCurrentPolicy(input.policy, jurisdiction);
  const after = assessCurrentPolicy(applied.policy, jurisdiction);
  // 정책 갱신은 품목을 바꾸지 않으므로 전후의 품목 순서가 같다.
  return {
    ok: true,
    changed: after.flatMap((item, index) =>
      canonicalJson(item) === canonicalJson(before[index])
        ? []
        : [
            {
              medicationId: item.medicationId,
              before: before[index],
              after: item,
            },
          ]
    ),
  };
}

process.stdout.write(JSON.stringify(verify()) + "\n");
