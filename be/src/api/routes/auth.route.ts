import express, { Router, type Request } from "express";
import {
  loginRequest,
  profileRequest,
  signupRequest,
  type AccountResponse,
} from "../../dto/auth.dto.js";
import type { Accounts } from "../../services/account.js";
import { fail, ok } from "../../services/result.js";
import type { FailureName } from "../failures.js";
import { parseOr, resultSender } from "../result-response.js";
import "../history-owner.js";

/** 가입 경로가 낼 수 있는 실패. OpenAPI 오류 응답도 이 목록에서 만든다. */
export const signupFailures = [
  "invalid_auth_request",
  "email_taken",
] as const satisfies readonly FailureName[];
export const loginFailures = [
  "invalid_auth_request",
  "invalid_credentials",
] as const satisfies readonly FailureName[];
export const meFailures = [
  "not_signed_in",
] as const satisfies readonly FailureName[];
export const profileFailures = [
  "invalid_auth_request",
  "not_signed_in",
] as const satisfies readonly FailureName[];
const sendSignup = resultSender(signupFailures);
const sendLogin = resultSender(loginFailures);
const sendMe = resultSender(meFailures);
const sendProfile = resultSender(profileFailures);

/**
 * 세션 ID를 새로 받아(세션 고정 공격 방지) 계정을 붙인다.
 * 비회원 기록 이관은 Service가 옛 세션 ID로 끝낸 뒤에 부른다.
 */
function signIn(request: Request, accountId: string) {
  return new Promise<void>((resolve, reject) =>
    request.session.regenerate((error: unknown) => {
      if (error) return reject(error);
      request.session.accountId = accountId;
      request.session.assessmentHistoryEnabled = true;
      request.session.save((saveError: unknown) =>
        saveError ? reject(saveError) : resolve()
      );
    })
  );
}

export function createAuthRouter(accounts: Accounts) {
  const router = Router();
  router.use(express.json({ limit: "16kb" }));
  // 쿠키 경로를 /api로 넓히기 전의 쿠키(/api/assessments)가 남아 있으면 더 구체적인 경로라 먼저 읽혀
  // 로그인한 세션 대신 옛 비회원 세션으로 조회 기록이 나온다. 인증 요청 때 지운다.
  router.use((_request, response, next) => {
    response.clearCookie("yakgwa.sid", { path: "/api/assessments" });
    next();
  });
  router.post("/signup", async (request, response) => {
    const body = parseOr(signupRequest, request.body, "invalid_auth_request");
    if (!body.ok) {
      sendSignup(response, body);
      return;
    }
    const created = await accounts.signup(body.value, request.sessionID);
    if (created.ok) await signIn(request, created.value.id);
    sendSignup<AccountResponse>(response, created);
  });
  router.post("/login", async (request, response) => {
    const body = parseOr(loginRequest, request.body, "invalid_auth_request");
    if (!body.ok) {
      sendLogin(response, body);
      return;
    }
    const account = await accounts.login(body.value, request.sessionID);
    if (account.ok) await signIn(request, account.value.id);
    sendLogin<AccountResponse>(response, account);
  });
  router.post("/logout", (request, response) => {
    request.session.destroy(() => {
      response.clearCookie("yakgwa.sid", { path: "/api" });
      response.status(204).end();
    });
  });
  router.get("/me", async (request, response) => {
    const { accountId } = request.session;
    const account = accountId ? await accounts.find(accountId) : null;
    sendMe<AccountResponse>(
      response,
      account ? ok(account) : fail("not_signed_in")
    );
  });
  router.patch("/me", async (request, response) => {
    const body = parseOr(profileRequest, request.body, "invalid_auth_request");
    if (!body.ok) {
      sendProfile(response, body);
      return;
    }
    const { accountId } = request.session;
    const account = accountId
      ? await accounts.updateProfile(accountId, body.value)
      : null;
    sendProfile<AccountResponse>(
      response,
      account ? ok(account) : fail("not_signed_in")
    );
  });
  return router;
}
