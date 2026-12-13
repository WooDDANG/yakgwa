import request from "supertest";
import { expect, test } from "vitest";
import { hashPassword, verifyPassword } from "../src/services/account.js";
import { createTestApp, inMemoryAccounts } from "./support/test-app.js";

const credentials = {
  email: "Traveler@Example.com",
  password: "correct-horse",
  name: "여행자",
};

function appWithAccounts() {
  const accountRepository = inMemoryAccounts();
  const agent = request.agent(createTestApp({ accountRepository }));
  return { agent, accountRepository };
}

test("비밀번호는 해시로만 저장하고 맞는 비밀번호만 통과한다", async () => {
  const stored = await hashPassword("secret-pass");
  expect(stored).not.toContain("secret-pass");
  expect(await verifyPassword("secret-pass", stored)).toBe(true);
  expect(await verifyPassword("other-pass", stored)).toBe(false);
  expect(await verifyPassword("x", "broken")).toBe(false);
});

test("가입하면 바로 로그인되고 이메일은 소문자로 저장하며 비회원 기록을 계정으로 옮긴다", async () => {
  const { agent, accountRepository } = appWithAccounts();
  await agent.get("/api/auth/me").expect(401);
  const signup = await agent
    .post("/api/auth/signup")
    .send(credentials)
    .expect(200);
  expect(signup.body).toMatchObject({
    email: "traveler@example.com",
    name: "여행자",
  });
  expect(signup.body).not.toHaveProperty("passwordHash");
  expect(accountRepository.adopted).toHaveLength(1);
  const me = await agent.get("/api/auth/me").expect(200);
  expect(me.body.id).toBe(signup.body.id);
});

test("같은 이메일 재가입은 409, 틀린 비밀번호는 401이다", async () => {
  const { agent } = appWithAccounts();
  await agent.post("/api/auth/signup").send(credentials).expect(200);
  await agent.post("/api/auth/logout").expect(204);
  const again = await agent
    .post("/api/auth/signup")
    .send(credentials)
    .expect(409);
  expect(again.body.code).toBe("EMAIL_TAKEN");
  await agent
    .post("/api/auth/login")
    .send({ email: credentials.email, password: "wrong-password" })
    .expect(401);
  await agent
    .post("/api/auth/login")
    .send({ email: "nobody@example.com", password: "whatever12" })
    .expect(401);
  await agent
    .post("/api/auth/login")
    .send({ email: credentials.email, password: credentials.password })
    .expect(200);
});

test("로그아웃하면 로그인 상태가 풀리고 프로필 이름을 바꿀 수 있다", async () => {
  const { agent } = appWithAccounts();
  await agent.post("/api/auth/signup").send(credentials).expect(200);
  const renamed = await agent
    .patch("/api/auth/me")
    .send({ name: "새 이름" })
    .expect(200);
  expect(renamed.body.name).toBe("새 이름");
  await agent.post("/api/auth/logout").expect(204);
  await agent.get("/api/auth/me").expect(401);
  await agent.patch("/api/auth/me").send({ name: "x" }).expect(401);
});

test("형식이 틀린 가입 요청은 400이다", async () => {
  const { agent } = appWithAccounts();
  await agent
    .post("/api/auth/signup")
    .send({ ...credentials, password: "short" })
    .expect(400);
  await agent
    .post("/api/auth/signup")
    .send({ ...credentials, email: "not-an-email" })
    .expect(400);
});

test("판정 요청의 여행 정보는 형식을 검증한다", async () => {
  const { assessmentRequest } = await import("../src/dto/assessment.dto.js");
  const base = {
    destination: "JP",
    medications: [{ medicationId: crypto.randomUUID() }],
  };
  const trip = { purpose: "관광", startDate: "2026-12-20", stayDays: 5 };
  expect(assessmentRequest.safeParse({ ...base, trip }).success).toBe(true);
  expect(assessmentRequest.safeParse(base).success).toBe(true);
  for (const bad of [
    { ...trip, stayDays: 0 },
    { ...trip, startDate: "2026-13-40" },
    { ...trip, purpose: "" },
  ])
    expect(assessmentRequest.safeParse({ ...base, trip: bad }).success).toBe(
      false
    );
});

test("옛 경로의 세션 쿠키는 인증 요청 때 지운다", async () => {
  const { agent } = appWithAccounts();
  const response = await agent.get("/api/auth/me").expect(401);
  expect(String(response.headers["set-cookie"])).toMatch(
    /yakgwa\.sid=;[^,]*Path=\/api\/assessments/
  );
});
