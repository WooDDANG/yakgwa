import { z } from "zod";

/**
 * 규정 근거의 등급. 규제 지식 DB(`yakgwa_docs`의 `legal_basis.authority`)의 값을 그대로 쓴다(#450, D24).
 * 앞쪽일수록 법적 효력이 높다: 법률 > 정령 > 성령 > 告示·통지 > 안내문 > 참고.
 * 같은 순위(DB `authority_rank`)의 값이 여럿이다(`notice`·`official_list`는 4, `guidance`·`official_guidance`는 5).
 * 응답에서 `authority`는 이미 출처 기관 이름이라, 등급은 `grade`라는 이름으로 내려 준다.
 */
export const evidenceGrades = [
  "law",
  "cabinet_order",
  "ministerial_ordinance",
  "notice",
  "official_list",
  "guidance",
  "official_guidance",
  "official_faq",
  "official_guidance_en",
  "reference",
] as const;
export type EvidenceGrade = (typeof evidenceGrades)[number];

const text = z.string().trim().min(1);
const line = z.number().int().positive();

/**
 * 인용문의 원문 위치. DB `legal_basis`의 `locator`(조문 표기), `file`, `line_start`, `line_end`와 같은 뜻이다.
 * 하나 이상 적는다.
 */
export const quoteLocation = z
  .strictObject({
    locator: text.optional().meta({
      description: "조문 표기(예: 関税法 第六十九条の十一第一項第一号)",
    }),
    file: text.optional().meta({ description: "원문 파일 경로" }),
    lineStart: line
      .optional()
      .meta({ description: "원문 파일의 시작 줄(1부터)" }),
    lineEnd: line.optional().meta({ description: "원문 파일의 끝 줄" }),
  })
  .refine(
    ({ locator, file, lineStart, lineEnd }) =>
      [locator, file, lineStart, lineEnd].some((value) => value !== undefined),
    { message: "locator·file·lineStart·lineEnd 중 하나는 있어야 함" }
  )
  .refine(
    ({ lineStart, lineEnd }) =>
      lineEnd === undefined ||
      (lineStart !== undefined && lineEnd >= lineStart),
    { message: "lineEnd는 lineStart 이상이어야 함" }
  );
export type QuoteLocation = z.infer<typeof quoteLocation>;

/**
 * 인용문의 검증 결과. DB `legal_basis`의 `quote_verified`, `quote_found_line`, `verify_note`와 같은 뜻이다.
 * 원문 대조를 마친 기록이고, 적재가 하는 원문 스냅샷 대조와는 따로 검사한다.
 */
export const quoteVerification = z.strictObject({
  verified: z.boolean(),
  foundLine: line.optional().meta({ description: "원문에서 인용문을 찾은 줄" }),
  note: text.optional(),
});
export type QuoteVerification = z.infer<typeof quoteVerification>;

/** 근거 한 건에 붙는 원문 인용 필드(#450). 모두 선택이고, 인용문(`quote`)이 없으면 나머지도 없어야 한다. */
export const evidenceQuoteFields = {
  quote: text.optional().meta({
    description:
      "원문 인용문. 연결된 원문 스냅샷에 실제로 있는 문장입니다. 인용이 없는 근거에는 없습니다.",
  }),
  quoteLocation: quoteLocation.optional().meta({
    description: "인용문의 원문 위치(조문 표기, 파일, 줄)",
  }),
  grade: z.enum(evidenceGrades).optional().meta({
    description:
      "근거 등급. 법률(law) > 정령(cabinet_order) > 성령(ministerial_ordinance) > 告示·통지(notice, official_list) > 안내문(guidance, official_guidance) > FAQ(official_faq) > 영문 안내(official_guidance_en) > 참고(reference)",
  }),
  translation: text.optional().meta({ description: "인용문의 한국어 번역" }),
  quoteVerification: quoteVerification.optional().meta({
    description: "인용문의 원문 대조 결과(verified, 찾은 줄, 메모)",
  }),
};

/** 인용문 없이 인용 부속 필드(위치·등급·번역·검증 결과)만 있는 근거를 가려낸다. */
export function hasQuoteFieldsWithoutQuote(evidence: {
  quote?: unknown;
  quoteLocation?: unknown;
  grade?: unknown;
  translation?: unknown;
  quoteVerification?: unknown;
}) {
  return (
    evidence.quote === undefined &&
    (evidence.quoteLocation !== undefined ||
      evidence.grade !== undefined ||
      evidence.translation !== undefined ||
      evidence.quoteVerification !== undefined)
  );
}
