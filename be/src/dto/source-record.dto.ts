import { z } from "zod";
import { sourceIdPattern, sourceRecordFile } from "../entity/policy-source.js";

/**
 * 출처 레코드(#324, ADR-0011). 모든 공식 출처의 ID·주소·관할·형식·언어·기관과 원문 스냅샷의 원본은
 * 정책 원본의 `data/policies/sources/<출처 ID>.json` 하나이고, 이 스키마가 그 파일에 ID를 더한 모양이다.
 * 원문 스냅샷(`snapshot`)이 있으면 규정이 근거로 쓸 수 있는 승인된 출처, `null`이면 참조 출처다.
 *
 * AI(변경 점검기, 규제 지식 레지스트리, Delta v2, 연구 에이전트)는 이 레코드를 모은 생성물
 * `contracts/source/catalog.json`을 읽고, 여기 있는 출처 ID만 쓴다.
 */
export const sourceRecord = z.strictObject({
  id: z.string().regex(sourceIdPattern),
  ...sourceRecordFile.shape,
});

export type SourceRecord = z.infer<typeof sourceRecord>;
