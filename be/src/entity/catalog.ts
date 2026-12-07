/** 카탈로그 원본의 품목 한 행(원본 품목 행). 카탈로그 적재본의 품목 행(CatalogEntry)으로 저장한다. */
export interface CatalogItem {
  itemCode: string;
  productName: string;
  manufacturer: string | null;
  permitStatus: string | null;
  prescriptionClassRaw: string | null;
  ingredientText: string | null;
}

/** 카탈로그 적재본 하나를 적재하는 입력. 같은 원본 해시의 적재본이 있으면 다시 쓰지 않는다. */
export interface CatalogImportInput {
  sourceLocation: string;
  sourceSha256: string;
  /** 원본을 낸 출처 기관 */
  provider: string;
  importedAt: Date;
  /** 품목기준코드별 품목 행 */
  items: ReadonlyMap<string, CatalogItem>;
}
