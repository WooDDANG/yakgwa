import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  jpReferenceTables,
  type JpReference,
} from "../src/entity/jp-reference.js";
import {
  parsePolicyFiles,
  readPolicyFilesFromDirectory,
} from "../src/loaders/policy-release/policy-files.js";
import { jpReferenceSha256 } from "../src/repositories/jp-reference.js";

const policyRoot = fileURLToPath(
  new URL("../../data/policies", import.meta.url)
);

async function realFiles() {
  return readPolicyFilesFromDirectory(policyRoot);
}
async function realReference() {
  const policy = parsePolicyFiles(await realFiles());
  return { policy, reference: policy.jpReference! };
}
/** 정책 원본 사본에서 테이블 한 파일을 고쳐 파싱 오류 문장을 돌려준다. */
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

describe("일본 참조 데이터(정책 JSON)", () => {
  test("원본 규칙 DB와 같은 행 수로 읽는다", async () => {
    const { reference } = await realReference();
    const counts = Object.fromEntries(
      jpReferenceTables.map((table) => [table, reference[table].length])
    );
    expect(counts).toEqual({
      sources: 82,
      source_files: 128,
      legal_basis: 332,
      control_categories: 8,
      psychotropic_schedules: 3,
      designated_medical_use_codes: 12,
      lists: 15,
      substances: 1207,
      substance_names: 2750,
      substance_categories: 1208,
      substance_medical_uses: 422,
      list_clauses: 3,
      psychotropic_carry_limits_law: 82,
      psychotropic_carry_limits_ncd: 81,
      no_quantity_items: 142,
      // 판정 설계·검수 기록(#460)
      evaluation_stages: 3,
      verdict_vocabulary: 7,
      verdict_precedence: 6,
      verdict_engine_mapping: 6,
      canonical_logic_types: 14,
      decisions: 29,
      draft_logic_types: 30,
      draft_logic_type_basis: 240,
      draft_logic_type_canonical_map: 44,
      draft_rules: 71,
      draft_rule_basis: 429,
      draft_rule_exceptions: 47,
      draft_decision_rules: 64,
      draft_rule_parameter_overrides: 64,
      curated_rules: 38,
      curated_rule_decisions: 76,
      curated_rule_merges: 26,
      curated_dropped: 9,
      curated_open_items: 9,
      open_questions: 38,
      data_requirements: 42,
      table_provenance: 55,
      substance_chembl_candidates: 1794,
    });
  });

  test("향정 휴대 상한 82종은 모두 물질에 이어지고, 수량 무관 목록은 성분 35·제품 107이다", async () => {
    const { reference } = await realReference();
    const ids = new Set(reference.substances.map((s) => s.substance_id));
    expect(
      reference.psychotropic_carry_limits_law.filter(
        (l) => l.substance_id !== null && ids.has(l.substance_id)
      )
    ).toHaveLength(82);
    const perList: Record<string, number> = {};
    for (const { list_id } of reference.no_quantity_items)
      perList[list_id] = (perList[list_id] ?? 0) + 1;
    expect(
      (perList["no_quantity_unapproved_ingredient"] ?? 0) +
        (perList["no_quantity_brain_function"] ?? 0)
    ).toBe(35);
    expect(perList["no_quantity_product"]).toBe(107);
  });

  test("근거 332건은 모두 인용 검증을 통과한 행이다", async () => {
    const { reference } = await realReference();
    expect(reference.legal_basis.every((b) => b.quote_verified === 1)).toBe(
      true
    );
  });

  test("성분 분류 목록(JP.json)의 분류 코드와 종별이 참조 데이터와 어긋나지 않는다", async () => {
    const { policy, reference } = await realReference();
    const codes = new Set(
      reference.control_categories.map((c) => c.category_code)
    );
    const schedules = new Set(
      reference.psychotropic_schedules.map((s) => s.schedule_code)
    );
    for (const entry of Object.values(policy.classifications["JP"])) {
      if (entry.code !== "NOT_LISTED") expect(codes).toContain(entry.code);
      if (entry.schedule) expect(schedules).toContain(entry.schedule);
    }
  });

  test("성분 연결표(#456)의 물질 ID가 같은 물질·목록·분류·종별로 이어진다", async () => {
    const { policy, reference } = await realReference();
    const link = policy.ingredientLinks["JP"];
    const byId = new Map(reference.substances.map((s) => [s.substance_id, s]));
    expect(Object.keys(link.substances).length).toBeGreaterThan(0);
    for (const [id, linked] of Object.entries(link.substances)) {
      const row = byId.get(Number(id))!;
      expect(row.list_id).toBe(linked.listId);
      expect(row.schedule_code).toBe(linked.scheduleCode);
    }
    const linkedIds = Object.values(link.ingredients).flatMap((i) =>
      i.links.map((l) => l.substanceId)
    );
    for (const id of linkedIds) expect(byId.has(id)).toBe(true);
  });

  test("정책 JSON 테이블 38개와 내용 해시가 항상 같다", async () => {
    const { reference } = await realReference();
    const again = (await realReference()).reference;
    expect(jpReferenceSha256(reference)).toBe(jpReferenceSha256(again));
    expect(jpReferenceSha256(reference)).toMatch(/^[0-9a-f]{64}$/);
  });

  test("참조 데이터 파일이 없는 정책 원본은 null로 읽는다", async () => {
    const files = new Map(
      [...(await realFiles())].filter(
        ([path]) => !path.startsWith("jp-reference/")
      )
    );
    // 연결표·분류 목록과의 교차 검사는 참조 데이터가 있을 때만 한다
    expect(parsePolicyFiles(files).jpReference).toBeNull();
  });
});

describe("일본 참조 데이터 검증", () => {
  test("인용 검증을 통과하지 못한 근거를 거부한다", async () => {
    const error = await parseError("legal_basis", (rows) => {
      rows[0].quote_verified = 0;
    });
    expect(error).toContain("legal_basis cu-b01");
    expect(error).toContain("인용 검증을 통과하지 못함");
  });

  test("인용문이 비었거나 줄 범위가 거꾸로이거나 등급과 순위가 어긋난 근거를 거부한다", async () => {
    const empty = await parseError("legal_basis", (rows) => {
      rows[0].quote = "  ";
    });
    expect(empty).toContain("legal_basis cu-b01");
    const reversed = await parseError("legal_basis", (rows) => {
      rows[0].line_start = 10;
      rows[0].line_end = 5;
    });
    expect(reversed).toContain("lineEnd");
    const rank = await parseError("legal_basis", (rows) => {
      rows[0].authority_rank = 8;
    });
    expect(rank).toContain("등급과 순위");
    const unknown = await parseError("legal_basis", (rows) => {
      rows[0].authority = "rumor";
    });
    expect(unknown).toContain("legal_basis cu-b01");
  });

  test("기본 키가 겹치거나 외래 키가 끊기면 거부한다", async () => {
    const duplicate = await parseError("substances", (rows) => {
      rows[1].substance_id = rows[0].substance_id;
    });
    expect(duplicate).toContain("substances: 기본 키");
    const dangling = await parseError("substance_names", (rows) => {
      rows[0].substance_id = 999_999;
    });
    expect(dangling).toContain("substance_names.substance_id=[999999]");
  });

  test("알 수 없는 열이나 테이블 파일 누락을 거부한다", async () => {
    expect(
      await parseError("lists", (rows) => {
        rows[0].surprise = 1;
      })
    ).toContain("surprise");
    const files = new Map(await realFiles());
    files.delete("jp-reference/lists.json");
    expect(() => parsePolicyFiles(files)).toThrow("lists.json");
    files.set("jp-reference/other.json", "{}");
    expect(() => parsePolicyFiles(files)).toThrow("other");
  });

  test("분류 목록의 코드가 참조 데이터의 분류에 없으면 거부한다", async () => {
    const files = new Map(await realFiles());
    const path = "ingredient-classifications/JP.json";
    const list = JSON.parse(files.get(path)!);
    const [name] = Object.keys(list.ingredients);
    list.ingredients[name] = {
      ...list.ingredients[name],
      code: "N",
      schedule: undefined,
    };
    list.ingredients[name].code = "ZZ";
    files.set(path, JSON.stringify(list));
    expect(() => parsePolicyFiles(files)).toThrow();
  });
});

export type { JpReference };
