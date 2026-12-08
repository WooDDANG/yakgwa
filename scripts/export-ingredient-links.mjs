// 규제 지식 DB(yakgwa_docs `db/jp_rules.sqlite`)의 식약처 성분 → 일본 목록 물질 연결을
// 정책 원본 `data/policies/ingredient-links/JP.json`으로 내보낸다(#456, ADR-0015).
// DB는 읽기 전용으로만 연다. 사용: node scripts/export-ingredient-links.mjs <jp_rules.sqlite> [출력 경로]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

/** 연결표를 문서 DB에서 읽어 정책 원본 모양(키 정렬)으로 만든다. */
export function buildIngredientLinkTable(db) {
  const links = db
    .prepare(
      `SELECT l.m_code, l.substance_id, l.match_key, l.method,
              i.name_kr, i.name_en, i.base_name_en, i.name_en_method
         FROM mfds_ingredient_substance_links l
         JOIN mfds_ingredients i USING (m_code)
        ORDER BY l.m_code, l.substance_id`
    )
    .all();
  const substanceIds = [...new Set(links.map((l) => l.substance_id))].sort(
    (a, b) => a - b
  );
  const substances = {};
  for (const id of substanceIds) {
    const row = db
      .prepare(
        "SELECT list_id, schedule_code FROM substances WHERE substance_id = ?"
      )
      .get(id);
    const categories = db
      .prepare(
        "SELECT category_code FROM substance_categories WHERE substance_id = ? ORDER BY category_code"
      )
      .all(id)
      .map((c) => c.category_code);
    const names = (lang) =>
      db
        .prepare(
          // 이름(name)이 별칭(alias)보다 앞에 온다
          "SELECT name FROM substance_names WHERE substance_id = ? AND lang = ? ORDER BY name_type DESC"
        )
        .all(id, lang)
        .map((n) => n.name);
    substances[String(id)] = {
      listId: row.list_id,
      categories,
      scheduleCode: row.schedule_code ?? null,
      namesJa: names("ja"),
      namesEn: names("en"),
    };
  }
  const ingredients = {};
  for (const l of links) {
    ingredients[l.m_code] ??= {
      nameKr: l.name_kr,
      nameEn: l.name_en ?? null,
      baseNameEn: l.base_name_en ?? null,
      nameEnMethod: l.name_en_method,
      links: [],
    };
    ingredients[l.m_code].links.push({
      substanceId: l.substance_id,
      method: l.method,
      matchKey: l.match_key,
      interpretation: /^(base:)?stereoisomer_/.test(l.method),
    });
  }
  return { substances, ingredients };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dbPath, outArg] = process.argv.slice(2);
  if (!dbPath) {
    console.error(
      "사용: node scripts/export-ingredient-links.mjs <jp_rules.sqlite> [출력 경로]"
    );
    process.exit(2);
  }
  const out = resolve(
    outArg ??
      fileURLToPath(
        new URL("../data/policies/ingredient-links/JP.json", import.meta.url)
      )
  );
  const db = new DatabaseSync(resolve(dbPath), { readOnly: true });
  const table = buildIngredientLinkTable(db);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(table, null, 2)}\n`);
  console.log(
    `${out}: 성분 ${Object.keys(table.ingredients).length}개, 물질 ${Object.keys(table.substances).length}개`
  );
}
