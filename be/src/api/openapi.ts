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
import { sourcesResult } from "../dto/sources.dto.js";
import {
  maintenanceRunDetailResult,
  maintenanceRunListResult,
  maintenanceRunParams,
  maintenanceSnapshotParams,
} from "../dto/maintenance-run-view.dto.js";
import {
  maintenanceRunDetailFailures,
  maintenanceSnapshotFailures,
} from "./routes/maintenance-run-view.route.js";
import { assessmentRequest } from "../dto/assessment.dto.js";
import {
  historyList,
  historyParams,
  historyQuery,
  historyDetail,
  assessmentResponse,
} from "../dto/assessment-history.dto.js";
import {
  photoSearchRequest,
  photoSearchResult,
} from "../dto/medication-photo.dto.js";
import {
  accountResponse,
  loginRequest,
  profileRequest,
  signupRequest,
} from "../dto/auth.dto.js";
import {
  loginFailures,
  meFailures,
  profileFailures,
  signupFailures,
} from "./routes/auth.route.js";
import { searchQuery, searchResult } from "../dto/medication-search.dto.js";
import { healthResult } from "../dto/health.dto.js";
import { failureResponses, failures, type FailureName } from "./failures.js";
import { assessmentFailures } from "./routes/assessments.route.js";
import {
  historyListFailures,
  historyRecordFailures,
} from "./routes/assessment-history.route.js";
import { countriesFailures } from "./routes/countries.route.js";
import { sourcesFailures } from "./routes/sources.route.js";
import {
  medicationDetailFailures,
  medicationPhotoFailures,
  medicationSearchFailures,
} from "./routes/medications.route.js";

const registry = new OpenAPIRegistry();

function json(description: string, schema: z.ZodType) {
  return { description, content: { "application/json": { schema } } };
}

/**
 * 경로를 등록한다. 오류 응답은 경로의 실패 목록으로 실패 결과 표에서 만들고,
 * 어느 경로에서든 날 수 있는 500 INTERNAL_ERROR를 함께 싣는다.
 */
function registerPath({
  failures: routeFailures = [],
  ...route
}: Parameters<typeof registry.registerPath>[0] & {
  failures?: readonly FailureName[];
}) {
  registry.registerPath({
    ...route,
    responses: {
      ...route.responses,
      ...failureResponses([...routeFailures, "internal_error"]),
    },
  });
}

// 경로와 무관하게 날 수 있는 공통 실패. 정의되지 않은 경로, 내부 API 인증 실패를 포함한다.
const commonFailures = [
  "invalid_request",
  "payload_too_large",
  "unsupported_media_type",
  "not_found",
  "internal_error",
  "unauthorized",
] as const satisfies readonly FailureName[];
const commonError = z
  .strictObject({
    code: z.enum(commonFailures.map((name) => failures[name].code)),
  })
  .meta({
    id: "CommonError",
    description:
      "모든 경로에 공통인 오류 응답입니다. 정의되지 않은 경로는 404 NOT_FOUND, 내부 API 인증 실패는 401 UNAUTHORIZED, 경로별 코드가 없는 4xx 클라이언트 오류(요청 중단, 잘못된 압축 본문 등)는 원래 상태의 INVALID_REQUEST입니다.",
  });

registerPath({
  method: "get",
  path: "/health",
  summary: "서버 기동 확인",
  responses: {
    200: json("서버가 요청을 받습니다.", healthResult),
  },
});

registerPath({
  method: "get",
  path: "/api/countries",
  summary: "활성 정책 버전의 지원 목적지 국가",
  responses: {
    200: json("출발 국가와 지원 목적지", countriesResult),
  },
  failures: countriesFailures,
});

registerPath({
  method: "get",
  path: "/api/sources",
  summary: "활성 정책에 사용된 모든 공식 출처 목록",
  responses: {
    200: json("현재 정책에 사용된 공식 출처 목록", sourcesResult),
  },
  failures: sourcesFailures,
});

registerPath({
  method: "get",
  path: "/api/maintenance-runs",
  summary: "유지보수 실행 목록(시연용, 인증 없음)",
  description:
    "시연 화면이 쓰는 읽기 전용 경로입니다. 관리자 구분이 없고 시작 시각이 최근인 실행 최대 50개를 돌려줍니다. 실행 시작·승인·반려는 이 경로에 없습니다.",
  responses: {
    200: json("최근 유지보수 실행", maintenanceRunListResult),
  },
});

registerPath({
  method: "get",
  path: "/api/maintenance-runs/{runId}",
  summary: "유지보수 실행 상세와 단계별 이벤트(시연용, 인증 없음)",
  request: { params: maintenanceRunParams },
  responses: {
    200: json(
      "실행 상태, 실행 결과, 단계별 시각과 메시지, 수정안의 근거·정책 diff·변경 보고서·검증 시도",
      maintenanceRunDetailResult
    ),
  },
  failures: maintenanceRunDetailFailures,
});

registerPath({
  method: "get",
  path: "/api/maintenance-runs/{runId}/snapshots/{sha256}",
  summary: "근거 원문 스냅샷(시연용, 인증 없음)",
  description:
    "그 실행의 근거에 있는 원문 스냅샷만 AI에서 읽기 전용으로 중계합니다. 외부에서 수집한 원문이라 HTML도 글자(text/plain)로만 내려 줍니다.",
  request: { params: maintenanceSnapshotParams },
  responses: {
    200: {
      description: "원문 스냅샷 본문(text/plain 또는 application/pdf)",
      content: {
        "text/plain": { schema: { type: "string" } },
        "application/pdf": { schema: { type: "string", format: "binary" } },
      },
    },
  },
  failures: maintenanceSnapshotFailures,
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
  },
  failures: medicationSearchFailures,
});

registerPath({
  method: "post",
  path: "/api/medications/photo-search",
  summary: "약 사진으로 품목 찾기",
  description:
    "사진을 멀티모달 AI가 읽어 제품명·성분을 얻고, 우리 DB 품목 중 이름이 가까운 순으로 최대 5개를 돌려줍니다. 약이 아니거나 못 읽으면 candidates가 빕니다. 사진은 AI 모델 제공자(NVIDIA)에 한 번 보내지고 저장하지 않습니다.",
  request: {
    body: { content: { "application/json": { schema: photoSearchRequest } } },
  },
  responses: {
    200: json("읽은 내용과 가까운 품목", photoSearchResult),
  },
  failures: medicationPhotoFailures,
});

registerPath({
  method: "get",
  path: "/api/medications/{medicationId}",
  summary: "의약품 상세와 국가별 반입 요약",
  request: { params: medicationDetailParams },
  responses: {
    200: json("의약품 상세", medicationDetailResult),
  },
  failures: medicationDetailFailures,
});

const exampleMedicationId = "00000000-0000-4000-8000-000000000000";

registerPath({
  method: "post",
  path: "/api/assessments",
  summary: "목적지 의약품 반입 판정",
  description: [
    "검색 응답의 medicationId와 반입 수량·단위를 넣어 판정합니다.",
    "판정에 여행자 정보가 더 필요하면 응답 questions에 추가 질문이 답변 대기(AWAITING_ANSWER)로 나옵니다. 질문 ID는 `<fieldId>:<medicationId>`이고, 예전 질문 ID(`TRAVELER_DAILY_DOSE:<medicationId>`)의 답도 받습니다.",
    "같은 약 목록에 answers와 응답의 sessionId를 붙여 다시 보내면 판정이 갱신됩니다. 데모의 가상 전문 정제로 이 흐름을 재현할 수 있습니다.",
    "응답의 sessionId는 판정 세션입니다. 세션은 24시간 뒤 만료하며 정책 버전을 고정하지 않아, 언제나 현재 정책으로 판정합니다. sessionId를 주면 세션이 발급한 추가 질문의 답만 쓰고, 직전 판정 뒤 정책이 바뀌었으면 disclaimer 앞에 안내 문구를 붙입니다. 세션이 만료됐거나 없으면 409 `JUDGEMENT_SESSION_EXPIRED`를 돌려줍니다. 이때 sessionId 없이 같은 입력으로 다시 판정하면 새 세션이 시작됩니다. sessionId를 생략한 요청은 예전처럼 답을 받고 새 세션을 시작합니다.",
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
                    questionId: `medication.dailyDose:${exampleMedicationId}`,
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
                    questionId: `medication.dailyDose:${exampleMedicationId}`,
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
    200: json("판정 결과, 조회 기록 ID, 판정 세션 ID", assessmentResponse),
  },
  failures: assessmentFailures,
});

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
  },
  failures: historyListFailures,
});

registerPath({
  method: "get",
  path: "/api/assessments/history/{historyId}",
  summary: "당시 정책 버전으로 저장한 조회 기록 상세",
  security: [{ [sessionCookie.name]: [] }],
  request: { params: historyParams },
  responses: {
    200: json("판정 스냅샷과 당시 요청 입력", historyDetail),
  },
  failures: historyRecordFailures,
});

registerPath({
  method: "delete",
  path: "/api/assessments/history/{historyId}",
  summary: "현재 세션의 조회 기록 삭제",
  security: [{ [sessionCookie.name]: [] }],
  request: { params: historyParams },
  responses: {
    204: { description: "조회 기록을 삭제했습니다." },
  },
  failures: historyRecordFailures,
});

const authBody = (schema: z.ZodType) => ({
  body: { content: { "application/json": { schema } } },
});

registerPath({
  method: "post",
  path: "/api/auth/signup",
  summary: "이메일·비밀번호로 가입",
  description:
    "가입하면 바로 로그인되고, 지금 세션(비회원)의 조회 기록이 계정으로 옮겨집니다.",
  request: authBody(signupRequest),
  responses: { 200: json("가입한 계정", accountResponse) },
  failures: signupFailures,
});

registerPath({
  method: "post",
  path: "/api/auth/login",
  summary: "로그인",
  description:
    "로그인하면 지금 세션(비회원)의 조회 기록이 계정으로 옮겨집니다.",
  request: authBody(loginRequest),
  responses: { 200: json("로그인한 계정", accountResponse) },
  failures: loginFailures,
});

registerPath({
  method: "post",
  path: "/api/auth/logout",
  summary: "로그아웃",
  security: [{ [sessionCookie.name]: [] }],
  responses: { 204: { description: "로그아웃했습니다." } },
  failures: [],
});

registerPath({
  method: "get",
  path: "/api/auth/me",
  summary: "로그인한 계정",
  security: [{ [sessionCookie.name]: [] }],
  responses: { 200: json("로그인한 계정", accountResponse) },
  failures: meFailures,
});

registerPath({
  method: "patch",
  path: "/api/auth/me",
  summary: "프로필(이름) 수정",
  security: [{ [sessionCookie.name]: [] }],
  request: authBody(profileRequest),
  responses: { 200: json("수정한 계정", accountResponse) },
  failures: profileFailures,
});

export const openApiDocument = new OpenApiGeneratorV31([
  ...registry.definitions,
  // 경로와 무관하게 날 수 있는 오류 코드(정의되지 않은 경로, 내부 API 인증 실패 포함)를 한곳에 모은다.
  { type: "schema", schema: commonError },
]).generateDocument({
  openapi: "3.1.0",
  info: { title: "약과 데모 API", version: "1.0.0" },
});
