import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, test } from "vitest";
import {
  parsePolicyFiles,
  readPolicyFilesFromDirectory,
} from "../src/loaders/policy-release/policy-files.js";

const policyRoot = fileURLToPath(
  new URL("../../data/policies", import.meta.url)
);

async function jpTable() {
  const policy = parsePolicyFiles(
    await readPolicyFilesFromDirectory(policyRoot)
  );
  return policy.ingredientLinks.JP;
}

describe("성분 연결표 (#456)", () => {
  test("정책 원본에서 일본 연결표를 읽고, 모든 행에 연결 방법이 있다", async () => {
    const table = await jpTable();
    expect(table).toBeDefined();
    const links = Object.values(table.ingredients).flatMap((i) => i.links);
    expect(links.length).toBeGreaterThan(100);
    for (const link of links) {
      expect(link.method).toMatch(/^(base|stereoisomer_[a-z]+):[a-z_]+/);
      expect(table.substances[String(link.substanceId)]).toBeDefined();
    }
  });

  test("연결표 파일 검증: 없는 물질, 중복 연결, 방법과 어긋난 해석 표시를 거부한다", async () => {
    const table = await jpTable();
    const base = structuredClone(table);
    const parse = (mutate: (t: typeof base) => void) => {
      const copy = structuredClone(base);
      mutate(copy);
      return () =>
        parsePolicyFiles(
          new Map([
            ["release.json", JSON.stringify({ reviewedOn: "2026-12-04" })],
            ["ingredient-links/JP.json", JSON.stringify(copy)],
          ])
        );
    };
    expect(parse(() => {})).not.toThrow();
    expect(
      parse((t) => {
        t.ingredients.M230151.links[0].substanceId = 99999;
      })
    ).toThrow(/substances에 없음/);
    expect(
      parse((t) => {
        t.ingredients.M230151.links.push({ ...t.ingredients.M230151.links[0] });
      })
    ).toThrow(/중복/);
    expect(
      parse((t) => {
        t.ingredients.M265122.links[0].interpretation = false;
      })
    ).toThrow(/interpretation/);
    expect(
      parse((t) => {
        t.ingredients.M230151.links[0].interpretation = true;
      })
    ).toThrow(/interpretation/);
    expect(
      parse((t) => {
        t.ingredients.M230151.links = [];
      })
    ).toThrow();
    expect(
      parse((t) => {
        (t.ingredients as Record<string, unknown>)["x1"] =
          t.ingredients.M230151;
      })
    ).toThrow();
  });
});

/**
 * 문서 폴더의 규제 지식 DB(`yakgwa_docs/db/jp_rules.sqlite`)가 있을 때만 도는 재현 시험이다.
 * 경로는 환경 변수 YAKGWA_DOCS_DB로 준다. 식약처 품목 데이터는 크기 때문에 저장소에 없다(ADR-0014).
 */
const docsDb = process.env.YAKGWA_DOCS_DB;
describe.skipIf(!docsDb || !existsSync(docsDb))(
  "문서 DB 대조 (YAKGWA_DOCS_DB)",
  () => {
    async function open() {
      const { DatabaseSync } = await import("node:sqlite");
      return new DatabaseSync(docsDb!, { readOnly: true });
    }

    test("정책 연결표가 문서 DB의 연결 행과 한 줄도 어긋나지 않는다", async () => {
      const exporter = (await import(
        pathToFileURL(
          fileURLToPath(
            new URL(
              "../../scripts/export-ingredient-links.mjs",
              import.meta.url
            )
          )
        ).href
      )) as {
        buildIngredientLinkTable: (db: unknown) => unknown;
      };
      expect(exporter.buildIngredientLinkTable(await open())).toEqual(
        await jpTable()
      );
    });

    test("한국 마약류 정상 품목 대조: 마약 163/164, 한외마약 33/33, 향정 225/278이 일본 목록에 적중한다", async () => {
      const db = await open();
      const rows = db
        .prepare(
          `SELECT p.narcotic_kind_kr AS kind, count(DISTINCT p.item_seq) AS total,
                  count(DISTINCT CASE WHEN s.substance_id IS NOT NULL THEN p.item_seq END) AS hit
             FROM mfds_products p LEFT JOIN mfds_jp_screen s ON s.item_seq = p.item_seq
            WHERE p.status = '정상' AND p.narcotic_kind_kr IN ('마약', '한외마약', '향정')
            GROUP BY p.narcotic_kind_kr`
        )
        .all() as { kind: string; total: number; hit: number }[];
      const byKind = Object.fromEntries(
        rows.map(({ kind, total, hit }) => [kind, `${hit}/${total}`])
      );
      expect(byKind).toEqual({
        마약: "163/164",
        한외마약: "33/33",
        향정: "225/278",
      });
    });

    test("적중하지 않은 성분은 일본 목록의 일본어·영어 이름 어디에도 없다", async () => {
      const db = await open();
      const unhit = db
        .prepare(
          `SELECT DISTINCT i.base_name_en AS en FROM mfds_products p
             JOIN mfds_product_ingredients pi USING (item_seq)
             JOIN mfds_ingredients i USING (m_code)
            WHERE p.status = '정상' AND p.narcotic_kind_kr IN ('마약', '한외마약', '향정')
              AND p.item_seq NOT IN (SELECT item_seq FROM mfds_jp_screen WHERE substance_id IS NOT NULL)
              AND i.m_code NOT IN (SELECT m_code FROM mfds_ingredient_substance_links)`
        )
        .all() as { en: string }[];
      expect(unhit.map(({ en }) => en).sort()).toEqual(
        [
          "acetaminophen",
          "butorphanol",
          "chloral",
          "dextromethorphan",
          "doxylamine",
          "fenfluramine",
          "guaifenesin",
          "lemborexant",
          "nalbuphine",
          "oliceridine",
          "phenylephrine",
          "propofol",
          "thiopental",
          "zaleplon",
        ].sort()
      );
      for (const { en } of unhit) {
        const found = db
          .prepare(
            "SELECT count(*) AS n FROM substance_names WHERE lang = 'en' AND lower(name) LIKE ?"
          )
          .get(`%${en}%`) as { n: number };
        // 일본 목록의 이름과 부분 일치도 없어야 한다(chloral은 chloralose 같은 이름도 없어야 한다)
        expect(found.n, `${en}이 영어 이름에 있음`).toBe(0);
      }
      // 일본어 이름은 같은 성분의 가타카나 표기로 확인한다
      for (const ja of [
        "プロポフォール",
        "オリセリジン",
        "ナルブフィン",
        "ブトルファノール",
        "チオペンタール",
        "ザレプロン",
        "フェンフルラミン",
        "レンボレキサント",
        "抱水クロラール",
        "デキストロメトルファン",
        "ドキシラミン",
        "アセトアミノフェン",
        "フェニレフリン",
        "グアイフェネシン",
      ]) {
        const found = db
          .prepare(
            "SELECT count(*) AS n FROM substance_names WHERE lang = 'ja' AND name LIKE ?"
          )
          .get(`%${ja}%`) as { n: number };
        expect(found.n, `${ja}가 일본어 이름에 있음`).toBe(0);
      }
    });
  }
);
