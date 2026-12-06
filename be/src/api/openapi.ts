import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
} from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import {
  medicationDetailParams,
  medicationDetailResult,
} from "../dto/medication-detail.dto.js";
import { assessmentRequest, assessmentResult } from "../dto/assessment.dto.js";
import { searchQuery, searchResult } from "../dto/medication-search.dto.js";
import {
  assessmentError,
  invalidMedicationId,
  medicationNotFound,
  invalidSearchQueryError,
  policyReleaseUnavailableError,
} from "./errors.js";

const registry = new OpenAPIRegistry();

function json(description: string, schema: z.ZodType) {
  return { description, content: { "application/json": { schema } } };
}

const releaseUnavailable = json(
  "활성 정책 버전을 사용할 수 없습니다.",
  policyReleaseUnavailableError
);

registry.registerPath({
  method: "get",
  path: "/health",
  summary: "서버 기동 확인",
  responses: {
    200: json("서버가 요청을 받습니다.", z.object({ status: z.literal("ok") })),
  },
});

const country = z.object({
  code: z.string().regex(/^[A-Z]{2}$/),
  name: z.string(),
});

registry.registerPath({
  method: "get",
  path: "/api/countries",
  summary: "활성 정책 버전의 지원 목적지 국가",
  responses: {
    200: json(
      "출발 국가와 지원 목적지",
      z.object({
        origin: country,
        destinations: z.array(country),
      })
    ),
    503: releaseUnavailable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/medications",
  summary: "활성 정책 버전의 의약품 검색",
  description:
    "가상 시드에서 q에 가상을 입력하고 응답의 medicationId를 판정에 사용합니다.",
  request: { query: searchQuery },
  responses: {
    200: json("검색 결과", searchResult),
    400: json("검색어 형식이 잘못되었습니다.", invalidSearchQueryError),
    503: releaseUnavailable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/medications/{medicationId}",
  summary: "의약품 상세와 국가별 반입 요약",
  request: { params: medicationDetailParams },
  responses: {
    200: json("의약품 상세", medicationDetailResult),
    400: json(
      "품목 ID 형식 오류",
      z.object({ code: z.literal(invalidMedicationId.code) })
    ),
    404: json(
      "품목을 찾을 수 없습니다.",
      z.object({ code: z.literal(medicationNotFound.code) })
    ),
    503: releaseUnavailable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/assessments",
  summary: "목적지 의약품 반입 판정",
  description:
    "검색 응답의 medicationId를 넣어 가상 정제 6정을 판정할 수 있습니다.",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: assessmentRequest,
          example: {
            destination: "JP",
            medications: [
              {
                medicationId: "00000000-0000-4000-8000-000000000000",
                quantity: 6,
                unit: "tablet",
              },
            ],
          },
        },
      },
    },
  },
  responses: {
    200: json("판정 결과", assessmentResult),
    400: json(
      "요청 형식이 잘못되었거나 판정을 지원하지 않는 품목입니다.",
      assessmentError
    ),
    413: { description: "요청 본문이 16 KB를 초과합니다." },
    503: releaseUnavailable,
  },
});

export const openApiDocument = new OpenApiGeneratorV31(
  registry.definitions
).generateDocument({
  openapi: "3.1.0",
  info: { title: "약과 데모 API", version: "1.0.0" },
});
