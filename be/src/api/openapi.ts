import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
} from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import {
  medicationDetailParams,
  medicationDetailResult,
} from "../dto/medication-detail.dto.js";
import { countriesResult } from "../dto/countries.dto.js";
import { assessmentRequest } from "../dto/assessment.dto.js";
import {
  historyList,
  historyParams,
  historyQuery,
  historyDetail,
  historySnapshot,
} from "../dto/assessment-history.dto.js";
import { searchQuery, searchResult } from "../dto/medication-search.dto.js";
import {
  assessmentError,
  historyNotFound,
  historyUnavailable,
  invalidHistoryQuery,
  invalidMedicationId,
  medicationNotFound,
  invalidSearchQueryError,
  policyReleaseUnavailableError,
  commonError,
  errorCodeSchema,
  internalError,
  payloadTooLarge,
  unsupportedMediaType,
} from "./errors.js";

const registry = new OpenAPIRegistry();

function json(description: string, schema: z.ZodType) {
  return { description, content: { "application/json": { schema } } };
}

const internalServerError = json(
  "처리되지 않은 서버 오류입니다. 스택과 내부 메시지는 싣지 않습니다.",
  errorCodeSchema(internalError)
);

function registerPath(route: Parameters<typeof registry.registerPath>[0]) {
  registry.registerPath({
    ...route,
    responses: { ...route.responses, 500: internalServerError },
  });
}

const releaseUnavailable = json(
  "활성 정책 버전을 사용할 수 없습니다.",
  policyReleaseUnavailableError
);

registerPath({
  method: "get",
  path: "/health",
  summary: "서버 기동 확인",
  responses: {
    200: json("서버가 요청을 받습니다.", z.object({ status: z.literal("ok") })),
  },
});

registerPath({
  method: "get",
  path: "/api/countries",
  summary: "활성 정책 버전의 지원 목적지 국가",
  responses: {
    200: json("출발 국가와 지원 목적지", countriesResult),
    503: releaseUnavailable,
  },
});

registerPath({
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

registerPath({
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

const exampleMedicationId = "00000000-0000-4000-8000-000000000000";

registerPath({
  method: "post",
  path: "/api/assessments",
  summary: "목적지 의약품 반입 판정",
  description: [
    "검색 응답의 medicationId와 반입 수량·단위를 넣어 판정합니다.",
    "판정에 여행자 정보가 더 필요하면 응답 questions에 추가 질문이 답변 대기(AWAITING_ANSWER)로 나옵니다.",
    "같은 약 목록에 answers를 붙여 다시 보내면 판정이 갱신됩니다. 데모의 가상 전문 정제로 이 흐름을 재현할 수 있습니다.",
  ].join("\n\n"),
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: assessmentRequest,
          examples: {
            initial: {
              summary: "최초 요청",
              value: {
                destination: "JP",
                medications: [
                  {
                    medicationId: exampleMedicationId,
                    quantity: 60,
                    unit: "tablet",
                  },
                ],
              },
            },
            answered: {
              summary: "본인 1일 복용량 답변 재제출",
              value: {
                destination: "JP",
                medications: [
                  {
                    medicationId: exampleMedicationId,
                    quantity: 60,
                    unit: "tablet",
                  },
                ],
                answers: [
                  {
                    questionId: `TRAVELER_DAILY_DOSE:${exampleMedicationId}`,
                    value: { amount: 2 },
                  },
                ],
              },
            },
            dontKnow: {
              summary: "모름으로 답변",
              value: {
                destination: "JP",
                medications: [
                  {
                    medicationId: exampleMedicationId,
                    quantity: 60,
                    unit: "tablet",
                  },
                ],
                answers: [
                  {
                    questionId: `TRAVELER_DAILY_DOSE:${exampleMedicationId}`,
                    dontKnow: true,
                  },
                ],
              },
            },
          },
        },
      },
    },
  },
  responses: {
    200: json("판정 결과와 조회 기록 ID", historySnapshot),
    400: json(
      "요청 형식이 잘못되었거나 판정을 지원하지 않는 품목입니다. 압축 해제처럼 본문을 읽지 못하면 INVALID_REQUEST입니다.",
      assessmentError
    ),
    413: json(
      "요청 본문이 16 KB를 초과합니다.",
      errorCodeSchema(payloadTooLarge)
    ),
    415: json(
      "지원하지 않는 문자셋 또는 본문 인코딩입니다.",
      errorCodeSchema(unsupportedMediaType)
    ),
    503: json(
      "정책 버전 또는 조회 기록 저장소를 사용할 수 없습니다.",
      z.object({
        code: z.enum(["POLICY_RELEASE_UNAVAILABLE", historyUnavailable.code]),
      })
    ),
  },
});

const historyStorageUnavailable = json(
  "조회 기록 저장소를 사용할 수 없습니다.",
  z.object({ code: z.literal(historyUnavailable.code) })
);
const historyMissing = json(
  "조회 기록을 찾을 수 없습니다.",
  z.object({ code: z.literal(historyNotFound.code) })
);
const sessionCookie = registry.registerComponent(
  "securitySchemes",
  "assessmentSession",
  {
    type: "apiKey",
    in: "cookie",
    name: "yakgwa.sid",
  }
);

registerPath({
  method: "get",
  path: "/api/assessments/history",
  summary: "현재 세션의 조회 기록 목록",
  security: [{ [sessionCookie.name]: [] }],
  request: { query: historyQuery },
  responses: {
    200: json("조회 기록 목록", historyList),
    400: json(
      "페이지 요청 형식 오류",
      z.object({ code: z.literal(invalidHistoryQuery.code) })
    ),
    503: historyStorageUnavailable,
  },
});

registerPath({
  method: "get",
  path: "/api/assessments/history/{historyId}",
  summary: "당시 정책 버전으로 저장한 조회 기록 상세",
  security: [{ [sessionCookie.name]: [] }],
  request: { params: historyParams },
  responses: {
    200: json("판정 스냅샷과 당시 요청 입력", historyDetail),
    404: historyMissing,
    503: historyStorageUnavailable,
  },
});

registerPath({
  method: "delete",
  path: "/api/assessments/history/{historyId}",
  summary: "현재 세션의 조회 기록 삭제",
  security: [{ [sessionCookie.name]: [] }],
  request: { params: historyParams },
  responses: {
    204: { description: "조회 기록을 삭제했습니다." },
    404: historyMissing,
    503: historyStorageUnavailable,
  },
});

export const openApiDocument = new OpenApiGeneratorV31([
  ...registry.definitions,
  // 경로와 무관하게 날 수 있는 오류 코드(정의되지 않은 경로, 내부 API 인증 실패 포함)를 한곳에 모은다.
  { type: "schema", schema: commonError },
]).generateDocument({
  openapi: "3.1.0",
  info: { title: "약과 데모 API", version: "1.0.0" },
});
