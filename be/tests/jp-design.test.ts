import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { jpReferenceRows } from "../src/entity/jp-reference.js";
import { booleanColumns } from "../src/repositories/jp-reference.js";
import {
  draftPlaces,
  interpretationBoundRules,
  jpDesignRows,
} from "../src/entity/jp-design.js";
import {
  parsePolicyFiles,
  readPolicyFilesFromDirectory,
} from "../src/loaders/policy-release/policy-files.js";

/**
 * 판정 설계·검수 기록(#460, ADR-0017). 엔진은 읽지 않고 patcher와 검수가 쓴다.
 * MySQL 없이 정책 JSON만으로 검증한다(적재 쪽은 jp-reference-mysql.test.ts).
 */

const srcRoot = fileURLToPath(new URL("../src", import.meta.url));
const policyRoot = fileURLToPath(
  new URL("../../data/policies", import.meta.url)
);

async function realFiles() {
  return readPolicyFilesFromDirectory(policyRoot);
}
async function realDesign() {
  return parsePolicyFiles(await realFiles()).jpReference!;
}
/** 정책 원본 사본에서 테이블 한 파일을 고쳐 적재 거부 문장을 돌려준다(통과하면 null). */
async function parseError(
  table: string,
  edit: (rows: Record<string, unknown>[]) => void
) {
  const files = new Map(await realFiles());
  const path = `jp-reference/${table}.json`;
  const rows = JSON.parse(files.get(path)!).rows;
  edit(rows);
  files.set(path, JSON.stringify({ rows }));
  try {
    parsePolicyFiles(files);
  } catch (error) {
    return String(error);
  }
  return null;
}

describe("판정 설계·검수 기록(정책 JSON)", () => {
  test("표준 로직 유형 14개와 결정 D1~D29를 담는다", async () => {
    const design = await realDesign();
    expect(
      design.canonical_logic_types.map((t) => t.canonical_id)
    ).toHaveLength(14);
    expect(design.decisions.map((d) => d.decision_id).sort()).toEqual(
      Array.from({ length: 29 }, (_, i) => `D${i + 1}`).sort()
    );
    // 유형마다 평가 단계와 엔진 적용 계획이 있다
    const stages = new Set(design.evaluation_stages.map((s) => s.stage));
    for (const type of design.canonical_logic_types) {
      expect(stages).toContain(type.stage);
      expect(type.engine_plan).not.toBe("");
    }
  });

  test("결과값 → 엔진 상태 대응은 README D20과 같고 우선순위가 1~6으로 이어진다", async () => {
    const design = await realDesign();
    expect(
      Object.fromEntries(
        design.verdict_engine_mapping.map((m) => [
          m.verdict,
          [m.engine_status, m.required_procedure],
        ])
      )
    ).toMatchObject({
      PROHIBITED: ["PROHIBITED", null],
      IMPORT_CONFIRMATION_REQUIRED: [
        "APPROVAL_REQUIRED",
        "IMPORT_CONFIRMATION",
      ],
      ALLOWED: ["NO_RESTRICTION_FOUND", null],
      REQUIRES_REVIEW: ["UNKNOWN", null],
    });
    expect(
      design.verdict_precedence
        .map((p) => [p.precedence, p.verdict])
        .sort()
        .map(([order]) => order)
    ).toEqual([1, 2, 3, 4, 5, 6]);
    // 결합 우선순위: PROHIBITED > UNKNOWN(REQUIRES_REVIEW) > 허가 필요 > 허용
    const order = new Map(
      design.verdict_precedence.map((p) => [p.verdict, p.precedence])
    );
    expect(order.get("PROHIBITED")).toBe(1);
    expect(order.get("REQUIRES_REVIEW")).toBe(2);
    expect(order.get("ALLOWED")).toBe(6);
  });

  test("초안 규칙 71개는 확정 규칙 36·흡수 26·삭제 9로 각각 정확히 한 곳에 있다", async () => {
    const design = await realDesign();
    expect(design.draft_rules).toHaveLength(71);
    const count = { curated: 0, merged: 0, dropped: 0 };
    for (const [, where] of draftPlaces(design)) {
      expect(where).toHaveLength(1);
      count[where[0]]++;
    }
    expect(count).toEqual({ curated: 36, merged: 26, dropped: 9 });
    // 확정 규칙 38개 중 초안에 없는 것은 새 규칙 2개뿐이다
    const drafts = new Set(design.draft_rules.map((d) => d.rule_id));
    expect(
      design.curated_rules.filter((r) => !drafts.has(r.rule_id))
    ).toHaveLength(2);
  });

  test("초안이 어디에도 없으면 적재를 거부한다", async () => {
    const error = await parseError("curated_dropped", (rows) => {
      rows.shift();
    });
    expect(error).toContain("확정 규칙·흡수·삭제 어디에도 없음");
  });

  test("초안이 확정 규칙과 삭제 두 곳에 있으면 적재를 거부한다", async () => {
    const design = await realDesign();
    const kept = design.curated_rules.find((r) =>
      design.draft_rules.some((d) => d.rule_id === r.rule_id)
    )!;
    const error = await parseError("curated_dropped", (rows) => {
      rows.push({
        draft_rule_id: kept.rule_id,
        reason: "중복",
        moved_to: null,
      });
    });
    expect(error).toContain(`초안 규칙 ${kept.rule_id}`);
    expect(error).toContain("여러 곳에 있음(curated, dropped)");
  });

  test("초안이 흡수와 삭제 두 곳에 있으면 적재를 거부한다", async () => {
    const design = await realDesign();
    const merged = design.curated_rule_merges[0];
    const error = await parseError("curated_dropped", (rows) => {
      rows.push({
        draft_rule_id: merged.draft_rule_id,
        reason: "중복",
        moved_to: merged.rule_id,
      });
    });
    expect(error).toContain("여러 곳에 있음(merged, dropped)");
  });

  test("흡수 기록이 없는 초안 규칙 ID나 외래 키가 끊긴 행을 거부한다", async () => {
    const error = await parseError("curated_rule_merges", (rows) => {
      rows[0].draft_rule_id = "no-such-draft";
    });
    expect(error).toContain("curated_rule_merges.draft_rule_id");
  });

  test("해석에 기댄 결정 8개(D1 D2 D3 D4 D6 D7 D8 D15)에 묶인 규칙만 조회된다", async () => {
    const design = await realDesign();
    const interpretation = design.decisions
      .filter((d) => d.is_interpretation === 1)
      .map((d) => d.decision_id)
      .sort();
    expect(interpretation).toEqual([
      "D1",
      "D15",
      "D2",
      "D3",
      "D4",
      "D6",
      "D7",
      "D8",
    ]);
    const bound = interpretationBoundRules(design);
    expect(bound).toHaveLength(20);
    // 규칙 ID 순이고, 묶인 결정은 모두 해석이다
    expect(bound.map((b) => b.ruleId)).toEqual(
      bound.map((b) => b.ruleId).sort()
    );
    for (const { decisionIds } of bound)
      for (const id of decisionIds) expect(interpretation).toContain(id);
    expect(
      bound.find(
        (b) =>
          b.ruleId === "jp-narcotics_psychotropics-ergot-precursor-exemption"
      )?.decisionIds
    ).toEqual(["D1", "D2"]);
    // 해석 결정에 묶이지 않은 확정 규칙은 조회되지 않는다(자동 수정 대상)
    const boundIds = new Set(bound.map((b) => b.ruleId));
    const free = design.curated_rules.filter((r) => !boundIds.has(r.rule_id));
    expect(free.length).toBeGreaterThan(0);
  });

  test("해석 여부를 바꾸면 조회 결과가 따라 바뀐다", () => {
    const decisions = [
      { decision_id: "D1", is_interpretation: 1 },
      { decision_id: "D5", is_interpretation: 0 },
    ] as never;
    const links = [
      { rule_id: "r-b", decision_id: "D1" },
      { rule_id: "r-a", decision_id: "D5" },
      { rule_id: "r-a", decision_id: "D1" },
    ];
    expect(
      interpretationBoundRules({
        decisions,
        curated_rule_decisions: links,
      })
    ).toEqual([
      { ruleId: "r-a", decisionIds: ["D1"] },
      { ruleId: "r-b", decisionIds: ["D1"] },
    ]);
    expect(
      interpretationBoundRules({ decisions: [], curated_rule_decisions: links })
    ).toEqual([]);
  });

  test("ChEMBL 후보는 모두 미검증이고 ChEMBL ID와 릴리스를 함께 담는다", async () => {
    const design = await realDesign();
    const rows = design.substance_chembl_candidates;
    expect(rows.every((r) => r.verified === 0)).toBe(true);
    expect(rows.every((r) => r.chembl_release === "ChEMBL 37")).toBe(true);
    const matched = rows.filter((r) => r.chembl_id !== null);
    expect(matched.length).toBeGreaterThan(0);
    for (const { chembl_id } of matched)
      expect(chembl_id).toMatch(/^CHEMBL\d+$/);
    // 물질 또는 NCD 상한 중 하나에만 이어진다
    expect(
      rows.every((r) => (r.substance_id === null) !== (r.ncd_limit_id === null))
    ).toBe(true);
  });

  test("검증됨(verified=1)으로 표시된 ChEMBL 후보와 릴리스 없는 후보를 거부한다", async () => {
    expect(
      await parseError("substance_chembl_candidates", (rows) => {
        rows[0].verified = 1;
      })
    ).toContain("verified");
    expect(
      await parseError("substance_chembl_candidates", (rows) => {
        delete rows[0].chembl_release;
      })
    ).toContain("chembl_release");
  });

  test("기본 키 중복과 알 수 없는 열을 거부한다", async () => {
    expect(
      await parseError("decisions", (rows) => {
        rows[1].decision_id = rows[0].decision_id;
      })
    ).toContain("decisions: 기본 키");
    expect(
      await parseError("decisions", (rows) => {
        rows[0].surprise = 1;
      })
    ).toContain("surprise");
    expect(
      await parseError("decisions", (rows) => {
        rows[0].is_interpretation = 2;
      })
    ).toContain("is_interpretation");
  });

  test("초안 규칙의 근거는 모두 인용 검증을 통과한 근거 마스터에 이어진다", async () => {
    const design = await realDesign();
    const verified = new Set(
      design.legal_basis
        .filter((b) => b.quote_verified === 1)
        .map((b) => b.basis_id)
    );
    for (const row of design.draft_rule_basis)
      expect(verified).toContain(row.basis_id);
  });
});

describe("적재기의 불리언 열", () => {
  test("0/1만 받는 열은 모두 MySQL에서 불리언으로 적재한다(목록에 빠지면 적재가 깨진다)", () => {
    const flagLike: string[] = [];
    for (const schema of Object.values(jpReferenceRows)) {
      for (const [column, field] of Object.entries(schema.shape)) {
        const accepts = (value: unknown) => field.safeParse(value).success;
        if (accepts(0) && accepts(1) && !accepts(2) && !accepts(-1))
          flagLike.push(column);
      }
    }
    for (const column of flagLike) expect(booleanColumns).toContain(column);
    // 목록의 열은 모두 어떤 테이블에 실제로 있다
    const all = new Set(
      Object.values(jpReferenceRows).flatMap((s) => Object.keys(s.shape))
    );
    for (const column of booleanColumns) expect(all).toContain(column);
  });
});

describe("판정 엔진은 설계·검수 기록을 읽지 않는다", () => {
  /** 엔진과 그 바깥 계층(판정·서비스·API·DTO)의 소스 */
  function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? sources(join(dir, entry.name))
        : entry.name.endsWith(".ts")
          ? [join(dir, entry.name)]
          : []
    );
  }
  const engineDirs = ["policies", "services", "api", "dto", "middlewares"];
  const forbidden = [
    /jp-design/,
    /jpDesign/,
    /jpDecision\b|jpLogicType\b|jpDraft\w*|jpCurated\w*|jpEvaluationStage|jpVerdict\w*|jpOpenQuestion|jpDataRequirement|jpTableProvenance|jpChemblCandidate/,
    /\b(canonical_logic_types|draft_rules|curated_rules|curated_rule_decisions|substance_chembl_candidates|open_questions|data_requirements|table_provenance|verdict_engine_mapping)\b/,
  ];

  test("policies·services·api·dto·middlewares는 설계 테이블과 모델을 import하거나 이름으로 부르지 않는다", () => {
    const files = engineDirs.flatMap((dir) => sources(join(srcRoot, dir)));
    expect(files.length).toBeGreaterThan(20);
    const offenders = files.filter((file) => {
      const text = readFileSync(file, "utf8");
      return forbidden.some((pattern) => pattern.test(text));
    });
    expect(offenders.map((f) => f.slice(srcRoot.length))).toEqual([]);
  });

  test("설계 테이블 이름은 jp-design.ts 한 곳에서만 정의한다", () => {
    const design = Object.keys(jpDesignRows);
    expect(design).toHaveLength(23);
    const text = readFileSync(join(srcRoot, "entity/jp-design.ts"), "utf8");
    for (const table of design) expect(text).toContain(`${table}:`);
  });
});
