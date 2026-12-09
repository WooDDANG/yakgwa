/**
 * 식약처 성분(원료코드, M코드) → 일본 규제 목록 물질 연결표. 정책 원본의
 * `ingredient-links/<나라 코드>.json`에서 읽는다(ADR-0015).
 *
 * 연결표의 물질 식별자(`substanceId`)는 규제 지식 DB(yakgwa_docs `db/jp_rules.sqlite`)의
 * `substances.substance_id`와 같은 값이다. 물질 1,207행을 옮기는 후속 작업(#458)이 같은 ID로 이어 붙인다.
 */

/** 연결 방법을 적는 문자열. 예: `base:chembl_inn`, `base:kana_romaji_confirmed`, `stereoisomer_es:chembl_inn` */
export type IngredientLinkMethod = string;

/** 연결 방법이 광학 이성질체 접두사(es, lev, dex, ar)를 떼고 맞춘 것인지. 해석이므로 판단 보류 대상이다. */
export const isStereoisomerMethod = (method: IngredientLinkMethod) =>
  /^(base:)?stereoisomer_/.test(method);

/** 연결표가 가리키는 일본 규제 목록의 물질 하나 */
export interface LinkedSubstance {
  /** 규제 지식 DB의 `substances.substance_id` */
  listId: string;
  /** 일본 규제 목록 DB의 분류 코드(N, N_DEEMED, P, S, SRM, C, O, DS). 목록 DB의 `substance_categories`다. */
  categories: string[];
  /** 향정 종별(P1~P3). 물질 행에 적혀 있을 때만 있다. */
  scheduleCode: string | null;
  /** 일본어 이름과 별칭. 일본 법령 목록은 일본어 이름만 있다. */
  namesJa: string[];
  /** 영문 이름과 별칭. 일본 법령 목록 물질에는 없다. */
  namesEn: string[];
}

/** 성분 하나가 물질 하나에 이어진 행 */
export interface IngredientLink {
  substanceId: number;
  method: IngredientLinkMethod;
  /** 방법이 비교한 값. 이름 일치는 비교 키, 가나 로마자는 유사도다. */
  matchKey: string;
  /** 광학 이성질체로 이은 해석이면 true. 이 연결은 판단 보류 대상이다. */
  interpretation: boolean;
}

export interface LinkedIngredient {
  nameKr: string;
  nameEn: string | null;
  baseNameEn: string | null;
  /** 영문명을 정한 방법(문서 DB `mfds_ingredients.name_en_method`) */
  nameEnMethod: string;
  links: IngredientLink[];
}

/** 나라 한 곳의 성분 연결표. 키는 원료코드(M코드)와 물질 ID(문자열)다. */
export interface IngredientLinkTable {
  substances: Record<string, LinkedSubstance>;
  ingredients: Record<string, LinkedIngredient>;
}

/** 원료코드 하나를 연결표에서 찾은 결과 */
export type IngredientLinkResolution =
  | {
      /** 해석 없이 이어졌다. 이어진 물질의 분류를 판정에 쓸 수 있다. */
      status: "LINKED";
      hold: false;
      substanceIds: number[];
    }
  | {
      /** 광학 이성질체로 이었다(해석). 판단 보류다. */
      status: "INTERPRETED";
      hold: true;
      substanceIds: number[];
    }
  | {
      /**
       * 연결표에 없다. 영문명을 정하지 못했거나 일본 목록에 없어 이어지지 않은 성분이다.
       * "제한 없음"이 아니라 판단 보류다.
       */
      status: "UNLINKED";
      hold: true;
      substanceIds: [];
    };
