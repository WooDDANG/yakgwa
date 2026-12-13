import type { Request } from "express";
import { accountOwner } from "../entity/account.js";

declare module "express-session" {
  interface SessionData {
    accountId?: string;
  }
}

/** 조회 기록의 소유 키. 로그인했으면 계정, 아니면 비회원 세션이다. */
export function historyOwner(request: Request) {
  const { accountId } = request.session;
  return accountId ? accountOwner(accountId) : request.sessionID;
}
