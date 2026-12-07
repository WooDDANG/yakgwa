import request from "supertest";
import { expect, test } from "vitest";
import { createApp } from "../src/app.js";

test("Swagger UI에서 공개 데모 API와 다품목 요청 형식을 읽을 수 있다", async () => {
  const app = createApp({
    internalToken: "test-token",
    checkConnections: async () => ({ mysql: "ok", harness: "ok" }),
  });

  await request(app)
    .get("/api-docs")
    .redirects(1)
    .expect(200)
    .expect(/Swagger UI/);
  await request(app)
    .get("/api-docs/swagger-ui-init.js")
    .expect(200)
    .expect(/openapi\.json/);
  const { body } = await request(app).get("/openapi.json").expect(200);
  const { paths } = body;
  expect(Object.keys(paths).sort()).toEqual([
    "/api/assessments",
    "/api/assessments/history",
    "/api/assessments/history/{historyId}",
    "/api/countries",
    "/api/medications",
    "/api/medications/{medicationId}",
    "/health",
  ]);
  expect(
    paths["/api/assessments/history/{historyId}"].delete.responses
  ).toHaveProperty("204");
  // 조회 기록 상세는 재조회에 쓰는 당시 요청 입력을 함께 돌려준다.
  expect(
    paths["/api/assessments/history/{historyId}"].get.responses["200"].content[
      "application/json"
    ].schema.required
  ).toContain("input");
  // 기준별 다음 행동은 판정 응답에는 늘 있지만, 그 필드가 생기기 전에 저장된 조회 기록에는 없을 수 있다.
  const ruleOf = (schema: {
    properties: {
      medications: { items: { properties: { rules: { items: unknown } } } };
    };
  }) =>
    schema.properties.medications.items.properties.rules.items as {
      required: string[];
      properties: Record<string, unknown>;
    };
  const assessedRule = ruleOf(
    paths["/api/assessments"].post.responses["200"].content["application/json"]
      .schema
  );
  const storedRule = ruleOf(
    paths["/api/assessments/history/{historyId}"].get.responses["200"].content[
      "application/json"
    ].schema
  );
  expect(assessedRule.required).toContain("nextAction");
  expect(storedRule.properties).toHaveProperty("nextAction");
  expect(storedRule.required).not.toContain("nextAction");
  expect(paths["/api/medications"].get.parameters).toContainEqual(
    expect.objectContaining({
      name: "q",
      in: "query",
      required: true,
      schema: {
        type: "string",
        description: "앞뒤 공백을 제거한 뒤 길이가 1~100이어야 합니다.",
      },
    })
  );
  const requestBody =
    paths["/api/assessments"].post.requestBody.content["application/json"];
  expect(requestBody.schema.properties.medications).toMatchObject({
    minItems: 1,
    items: {
      properties: {
        quantity: { maximum: Number.MAX_SAFE_INTEGER },
        unit: {
          type: "string",
          description: "앞뒤 공백을 제거한 뒤 길이가 1~32여야 합니다.",
        },
      },
    },
  });
  // 판정 요청은 추가 질문의 답을, 응답은 질문의 상태를 계약으로 드러낸다.
  expect(requestBody.schema.properties).toHaveProperty("answers");
  expect(Object.keys(requestBody.examples)).toEqual([
    "initial",
    "answered",
    "dontKnow",
  ]);
  expect(
    paths["/api/assessments"].post.responses[200].content["application/json"]
      .schema.properties.questions.items.properties.state.enum
  ).toEqual(["AWAITING_ANSWER", "ANSWERED", "DONT_KNOW"]);
  const medicationSchema = requestBody.schema.properties.medications.items;
  expect(medicationSchema.properties.unit).not.toHaveProperty("minLength");
  expect(medicationSchema.properties.unit).not.toHaveProperty("maxLength");
  const responseSchema =
    paths["/api/assessments"].post.responses[200].content["application/json"]
      .schema;
  expect(
    responseSchema.properties.medications.items.properties.rules.items.required
  ).toContain("parameters");

  const [medication] = requestBody.examples.initial.value.medications;
  for (const invalid of [
    { ...medication, unit: " " },
    { ...medication, quantity: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    await request(app)
      .post("/api/assessments")
      .send({ ...requestBody.examples.initial.value, medications: [invalid] })
      .expect(400);
  }
  await request(app)
    .post("/api/assessments")
    .send({
      ...requestBody.examples.initial.value,
      medications: [{ ...medication, unit: `${" ".repeat(32)}tablet ` }],
    })
    .expect(503, {
      code: "POLICY_RELEASE_UNAVAILABLE",
    });
});

test("OpenAPI 문서가 공통 JSON 오류 코드를 드러낸다", async () => {
  const app = createApp({
    internalToken: "test-token",
    checkConnections: async () => ({ mysql: "ok", harness: "ok" }),
  });
  const { body } = await request(app).get("/openapi.json").expect(200);
  const codeOf = (response: {
    content: { "application/json": { schema: unknown } };
  }) => response.content["application/json"].schema;

  expect(body.components.schemas.CommonError.properties.code.enum).toEqual([
    "INVALID_REQUEST",
    "PAYLOAD_TOO_LARGE",
    "UNSUPPORTED_MEDIA_TYPE",
    "NOT_FOUND",
    "INTERNAL_ERROR",
    "UNAUTHORIZED",
  ]);
  const assessment = body.paths["/api/assessments"].post.responses;
  expect(JSON.stringify(codeOf(assessment[400]))).toContain(
    '"INVALID_REQUEST"'
  );
  expect(codeOf(assessment[413])).toMatchObject({
    properties: { code: { enum: ["PAYLOAD_TOO_LARGE"] } },
  });
  expect(codeOf(assessment[415])).toMatchObject({
    properties: { code: { enum: ["UNSUPPORTED_MEDIA_TYPE"] } },
  });
  for (const [path, methods] of Object.entries(body.paths)) {
    for (const [method, operation] of Object.entries(
      methods as Record<string, { responses: Record<string, never> }>
    )) {
      expect(
        codeOf(operation.responses[500]),
        `${method} ${path}`
      ).toMatchObject({
        properties: { code: { enum: ["INTERNAL_ERROR"] } },
      });
    }
  }
});

test("판정 경로의 OpenAPI 오류 응답이 실제로 내는 상태와 오류 코드를 모두 드러낸다", async () => {
  const app = createApp({
    internalToken: "test-token",
    checkConnections: async () => ({ mysql: "ok", harness: "ok" }),
  });
  const { body } = await request(app).get("/openapi.json").expect(200);
  const responses = body.paths["/api/assessments"].post.responses;
  const codes = (status: string) =>
    [
      ...JSON.stringify(
        responses[status].content["application/json"].schema
      ).matchAll(/"([A-Z_]+)"/g),
    ].map(([, code]) => code);

  expect(Object.keys(responses).sort()).toEqual([
    "200",
    "400",
    "413",
    "415",
    "500",
    "503",
  ]);
  expect(codes("400")).toEqual([
    "INVALID_ASSESSMENT_REQUEST",
    "UNSUPPORTED_MEDICATION",
    "INVALID_REQUEST",
  ]);
  expect(codes("413")).toEqual(["PAYLOAD_TOO_LARGE"]);
  expect(codes("415")).toEqual(["UNSUPPORTED_MEDIA_TYPE"]);
  expect(codes("503")).toEqual([
    "POLICY_RELEASE_UNAVAILABLE",
    "ASSESSMENT_HISTORY_UNAVAILABLE",
  ]);
  expect(codes("500")).toEqual(["INTERNAL_ERROR"]);
});

test("조회 경로의 OpenAPI 오류 응답이 실제로 내는 상태와 오류 코드를 드러낸다", async () => {
  const app = createApp({
    internalToken: "test-token",
    checkConnections: async () => ({ mysql: "ok", harness: "ok" }),
  });
  const { body } = await request(app).get("/openapi.json").expect(200);
  const errorCodes = (responses: Record<string, { content?: unknown }>) =>
    Object.fromEntries(
      Object.entries(responses)
        .filter(([status]) => Number(status) >= 400)
        .map(([status, { content }]) => [
          status,
          [...JSON.stringify(content).matchAll(/"([A-Z_]+)"/g)].map(
            ([, code]) => code
          ),
        ])
    );
  const internal = { 500: ["INTERNAL_ERROR"] };
  const policyRelease = { 503: ["POLICY_RELEASE_UNAVAILABLE"] };
  const historyStorage = { 503: ["ASSESSMENT_HISTORY_UNAVAILABLE"] };

  expect(errorCodes(body.paths["/health"].get.responses)).toEqual(internal);
  expect(errorCodes(body.paths["/api/countries"].get.responses)).toEqual({
    ...policyRelease,
    ...internal,
  });
  expect(errorCodes(body.paths["/api/medications"].get.responses)).toEqual({
    400: ["INVALID_SEARCH_QUERY"],
    ...policyRelease,
    ...internal,
  });
  expect(
    errorCodes(body.paths["/api/medications/{medicationId}"].get.responses)
  ).toEqual({
    400: ["INVALID_MEDICATION_ID"],
    404: ["MEDICATION_NOT_FOUND"],
    ...policyRelease,
    ...internal,
  });
  expect(
    errorCodes(body.paths["/api/assessments/history"].get.responses)
  ).toEqual({
    400: ["INVALID_HISTORY_QUERY"],
    ...historyStorage,
    ...internal,
  });
  for (const method of ["get", "delete"]) {
    expect(
      errorCodes(
        body.paths["/api/assessments/history/{historyId}"][method].responses
      )
    ).toEqual({
      404: ["HISTORY_NOT_FOUND"],
      ...historyStorage,
      ...internal,
    });
  }
});

test("판정 요청의 기존 오류 본문과 413 상태를 유지한다", async () => {
  const app = createApp({
    internalToken: "test-token",
    checkConnections: async () => ({ mysql: "ok", harness: "ok" }),
  });
  await request(app)
    .post("/api/assessments")
    .send({ destination: "JP", medications: null })
    .expect(400, {
      code: "INVALID_ASSESSMENT_REQUEST",
      issues: [
        {
          path: ["medications"],
          message: "Invalid input: expected array, received null",
        },
      ],
    });
  await request(app)
    .post("/api/assessments")
    .send({
      destination: "JP",
      medications: [
        {
          medicationId: "11111111-1111-4111-8111-111111111111",
          quantity: Number.MAX_SAFE_INTEGER + 1,
          unit: "tablet",
        },
      ],
    })
    .expect(400, {
      code: "INVALID_ASSESSMENT_REQUEST",
      issues: [
        {
          path: ["medications", 0, "quantity"],
          message: "Too big: expected int to be <=9007199254740991",
        },
      ],
    });
  await request(app)
    .post("/api/assessments")
    .send({ destination: "JP", medications: " ".repeat(16 * 1024) })
    .expect(413);
});
