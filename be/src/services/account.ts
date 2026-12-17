import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Account } from "../entity/account.js";
import { fail, ok, type Result } from "./result.js";

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number
) => Promise<Buffer>;
const KEY_LENGTH = 64;

/** `salt:hash`(둘 다 hex) 형식으로 만든다. */
export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, KEY_LENGTH);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = await scryptAsync(
    password,
    Buffer.from(salt, "hex"),
    KEY_LENGTH
  );
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export interface StoredAccount extends Account {
  passwordHash: string;
}

export interface AccountProfilePatch {
  name?: string;
  profileMascot?: string;
  noticeAcknowledged?: boolean;
}

export interface AccountRepository {
  /** 같은 이메일이 있으면 null */
  create(input: {
    email: string;
    name: string;
    passwordHash: string;
  }): Promise<Account | null>;
  findByEmail(email: string): Promise<StoredAccount | null>;
  find(id: string): Promise<Account | null>;
  updateProfile(
    id: string,
    patch: AccountProfilePatch
  ): Promise<Account | null>;
  /** 비회원 세션의 조회 기록을 계정으로 옮긴다. */
  adoptHistory(sessionId: string, accountId: string): Promise<void>;
}

export type AccountFailure = "email_taken" | "invalid_credentials";

export function createAccounts(repository: AccountRepository) {
  return {
    async signup(
      input: { email: string; name: string; password: string },
      guestSessionId: string
    ): Promise<Result<Account, "email_taken">> {
      const account = await repository.create({
        email: input.email,
        name: input.name,
        passwordHash: await hashPassword(input.password),
      });
      if (!account) return fail("email_taken");
      await repository.adoptHistory(guestSessionId, account.id);
      return ok(account);
    },
    async login(
      input: { email: string; password: string },
      guestSessionId: string
    ): Promise<Result<Account, "invalid_credentials">> {
      const stored = await repository.findByEmail(input.email);
      // 이메일이 없어도 해시 비교를 한 번 해서 응답 시간으로 가입 여부를 알 수 없게 한다.
      const matched = await verifyPassword(
        input.password,
        stored?.passwordHash ?? "00:00"
      );
      if (!stored || !matched) return fail("invalid_credentials");
      await repository.adoptHistory(guestSessionId, stored.id);
      return ok({
        id: stored.id,
        email: stored.email,
        name: stored.name,
        profileMascot: stored.profileMascot,
        noticeAcknowledged: stored.noticeAcknowledged,
      });
    },
    find: (id: string) => repository.find(id),
    updateProfile: (id: string, patch: AccountProfilePatch) =>
      repository.updateProfile(id, patch),
  };
}
export type Accounts = ReturnType<typeof createAccounts>;
