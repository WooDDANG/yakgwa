import request from "supertest";
import { expect, test } from "vitest";
import { PhotoReadError } from "../src/clients/medication-photo-reader.js";
import { photoSearchResult } from "../src/dto/medication-photo.dto.js";
import type { PhotoReading } from "../src/entity/medication-photo.js";
import {
  nameSimilarity,
  normalizeName,
  searchTerms,
} from "../src/services/medication-photo.js";
import { createTestApp } from "./support/test-app.js";

const reading = (patch: Partial<PhotoReading> = {}): PhotoReading => ({
  isMedication: true,
  productName: "타이레놀정 500mg",
  ingredients: ["아세트아미노펜"],
  dosageForm: "정",
  manufacturer: null,
  confidence: "high",
  ...patch,
});
const product = (medicationId: string, productName: string) => ({
  medicationId,
  data: {
    productName,
    medicationClass: "OTC" as const,
    ingredients: [],
  },
  dosageForm: "정",
});
const fixture = {
  medications: [
    product("11111111-1111-4111-8111-111111111111", "타이레놀정500밀리그램"),
    product("22222222-2222-4222-8222-222222222222", "타이레놀8시간이알서방정"),
    product("33333333-3333-4333-8333-333333333333", "게보린정"),
  ],
};
const photo = {
  image: Buffer.from("fake").toString("base64"),
  mime: "image/jpeg",
};

test("이름 비교는 함량·공백·기호를 무시하고 비슷할수록 1에 가깝다", () => {
  expect(normalizeName("타이레놀정 500mg")).toBe("타이레놀정");
  expect(nameSimilarity("타이레놀정 500mg", "타이레놀정500밀리그램")).toBe(1);
  expect(nameSimilarity("타이레놀정", "게보린정")).toBeLessThan(0.3);
  // DB 이름의 괄호(성분 표기)와 '밀리그람' 철자를 무시한다
  expect(
    nameSimilarity("타이레놀정 500mg", "타이레놀정500밀리그람(아세트아미노펜)")
  ).toBe(1);
  // DB 이름의 괄호(성분 표기)와 '밀리그람' 철자를 무시한다
  expect(
    nameSimilarity("타이레놀정 500mg", "타이레놀정500밀리그람(아세트아미노펜)")
  ).toBe(1);
});

test("검색어는 이름·제형을 뗀 앞부분·성분을 짧은 것까지 모은다", () => {
  expect(searchTerms(reading())).toEqual([
    "타이레놀정",
    "타이레놀",
    "타이레",
    "아세트아미노펜",
    "아세트",
  ]);
});

test("사진에서 읽은 이름과 가까운 우리 DB 품목을 가까운 순으로 돌려준다", async () => {
  const app = createTestApp({ fixture, photoReader: async () => reading() });
  const response = await request(app)
    .post("/api/medications/photo-search")
    .send(photo)
    .expect(200);
  const parsed = photoSearchResult.parse(response.body);
  expect(
    parsed.candidates.map(({ medication }) => medication.productName)
  ).toEqual(["타이레놀정500밀리그램", "타이레놀8시간이알서방정"]);
  expect(parsed.candidates[0].medication.productName).toBe(
    "타이레놀정500밀리그램"
  );
  expect(parsed.candidates[0].score).toBeGreaterThan(
    parsed.candidates[1].score
  );
});

test("약이 아니거나 이름을 못 읽으면 후보 없이 읽은 내용만 돌려준다", async () => {
  const app = createTestApp({
    fixture,
    photoReader: async () =>
      reading({ isMedication: false, productName: null }),
  });
  const response = await request(app)
    .post("/api/medications/photo-search")
    .send(photo)
    .expect(200);
  expect(response.body.candidates).toEqual([]);
});

test.each([
  [422, 400, "INVALID_PHOTO_REQUEST"],
  [502, 422, "PHOTO_UNREADABLE"],
  [503, 503, "PHOTO_READER_UNAVAILABLE"],
])("AI 서버가 %i이면 %i %s로 답한다", async (aiStatus, status, code) => {
  const app = createTestApp({
    fixture,
    photoReader: async () => {
      throw new PhotoReadError(aiStatus);
    },
  });
  const response = await request(app)
    .post("/api/medications/photo-search")
    .send(photo);
  expect(response.status).toBe(status);
  expect(response.body.code).toBe(code);
});

test("지원하지 않는 사진 형식은 AI를 부르기 전에 400이다", async () => {
  let called = false;
  const app = createTestApp({
    fixture,
    photoReader: async () => {
      called = true;
      return reading();
    },
  });
  await request(app)
    .post("/api/medications/photo-search")
    .send({ ...photo, mime: "image/gif" })
    .expect(400);
  expect(called).toBe(false);
});
