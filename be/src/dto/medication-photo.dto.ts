import { z } from "zod";
import { medicationSummary } from "./medication-search.dto.js";

export const photoMimeTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

/** 약 사진 검색 요청. FE는 사진을 줄여 base64로 보낸다. */
export const photoSearchRequest = z.object({
  image: z.string().min(1).max(6_000_000).meta({
    type: "string",
    description:
      "base64로 인코딩한 사진(디코딩 후 4 MB 이하). data: 접두사는 붙이지 않습니다.",
  }),
  mime: z.enum(photoMimeTypes),
});

/** 사진에서 읽은 내용. 이름·성분은 사진에 보이는 글자만 옮긴 것이다. */
export const photoReading = z.object({
  isMedication: z.boolean(),
  productName: z.string().nullable(),
  ingredients: z.array(z.string()),
  dosageForm: z.string().nullable(),
  manufacturer: z.string().nullable(),
  confidence: z.enum(["high", "medium", "low"]),
});

export const photoSearchResult = z.object({
  reading: photoReading,
  candidates: z.array(
    z.object({
      score: z.number().meta({
        description:
          "읽은 제품명과 품목명의 비슷한 정도(0~1). 클수록 가깝습니다.",
      }),
      medication: medicationSummary,
    })
  ),
});
