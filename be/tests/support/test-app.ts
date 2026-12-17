import {
  PhotoReadError,
  type PhotoReader,
} from "../../src/clients/medication-photo-reader.js";
import { createSearchByPhoto } from "../../src/services/medication-photo.js";
import {
  createAccounts,
  type AccountRepository,
  type StoredAccount,
} from "../../src/services/account.js";
import type { RequestHandler } from "express";
import session from "express-session";
import { createApp } from "../../src/app.js";
import { silentLogger, type Logger } from "../../src/config/logger.js";
import { fail } from "../../src/services/result.js";
import type { MaintenanceRuns } from "../../src/services/maintenance-run.js";
import {
  createMaintenanceRunViews,
  type MaintenanceRunViews,
} from "../../src/services/maintenance-run-view.js";
import { createAssessment } from "../../src/services/assessment.js";
import {
  createAssessmentHistory,
  type AssessmentHistory,
  type AssessmentHistoryRepository,
} from "../../src/services/assessment-history.js";
import type { ConnectionHealth } from "../../src/services/connection-health.js";
import type { JudgementSession } from "../../src/entity/judgement-session.js";
import type { JudgementSessionRepository } from "../../src/services/judgement-session.js";
import type { PolicyCatalog } from "../../src/services/policy-catalog.js";
import { inMemoryPolicyCatalog, type PolicyFixture } from "./policy-catalog.js";

export const testInternalToken = "test-token";

/** 계정 저장소의 in-memory 구현. 비회원 기록 이관은 호출만 기록한다. */
export function inMemoryAccounts(): AccountRepository & {
  adopted: [string, string][];
} {
  const accounts = new Map<string, StoredAccount>();
  const adopted: [string, string][] = [];
  return {
    adopted,
    async create(input) {
      if ([...accounts.values()].some(({ email }) => email === input.email))
        return null;
      const id = crypto.randomUUID();
      const stored: StoredAccount = {
        id,
        ...input,
        profileMascot: null,
        noticeAcknowledged: false,
      };
      accounts.set(id, stored);
      return {
        id,
        email: stored.email,
        name: stored.name,
        profileMascot: stored.profileMascot,
        noticeAcknowledged: stored.noticeAcknowledged,
      };
    },
    async findByEmail(email) {
      return [...accounts.values()].find((a) => a.email === email) ?? null;
    },
    async find(id) {
      const found = accounts.get(id);
      return found
        ? {
            id,
            email: found.email,
            name: found.name,
            profileMascot: found.profileMascot,
            noticeAcknowledged: found.noticeAcknowledged,
          }
        : null;
    },
    async updateProfile(id, patch) {
      const found = accounts.get(id);
      if (!found) return null;
      if (patch.name !== undefined) found.name = patch.name;
      if (patch.profileMascot !== undefined)
        found.profileMascot = patch.profileMascot;
      if (patch.noticeAcknowledged !== undefined)
        found.noticeAcknowledged = patch.noticeAcknowledged;
      return {
        id,
        email: found.email,
        name: found.name,
        profileMascot: found.profileMascot,
        noticeAcknowledged: found.noticeAcknowledged,
      };
    },
    async adoptHistory(sessionId, accountId) {
      adopted.push([sessionId, accountId]);
    },
  };
}

/**
 * 판정 결과 저장만 받는 조회 기록 저장소. 조회 기록의 목록·상세·삭제는 MySQL 통합 테스트가
 * 검증하므로, HTTP 테스트에서 그 경로가 필요하면 history.useCase를 직접 넘긴다.
 */
export function saveOnlyHistoryRepository(): AssessmentHistoryRepository {
  const unsupported = async (): Promise<never> => {
    throw new Error(
      "테스트 앱의 기본 조회 기록 저장소는 저장만 지원합니다. history.useCase를 넘기세요."
    );
  };
  return {
    async save() {},
    list: unsupported,
    remove: unsupported,
    find: unsupported,
  };
}

/**
 * 판정 세션 저장소의 in-memory 구현. 여러 테스트 앱에 같은 저장소를 넘기면
 * 정책이 바뀐 서버로 세션을 이어 가는 상황을 재현할 수 있다.
 */
export function inMemoryJudgementSessions(): JudgementSessionRepository & {
  sessions: Map<string, JudgementSession>;
} {
  const sessions = new Map<string, JudgementSession>();
  const copy = (session: JudgementSession): JudgementSession =>
    structuredClone(session);
  return {
    sessions,
    async find(id) {
      const session = sessions.get(id);
      return session ? copy(session) : null;
    },
    async create(session) {
      sessions.set(session.id, copy(session));
    },
    async update(id, change) {
      const session = sessions.get(id);
      if (!session) throw new Error(`판정 세션이 없습니다: ${id}`);
      sessions.set(id, copy({ ...session, ...change }));
    },
    async deleteExpired(now) {
      let removed = 0;
      for (const [id, { expiresAt }] of sessions) {
        if (expiresAt.getTime() <= now.getTime()) {
          sessions.delete(id);
          removed++;
        }
      }
      return removed;
    },
  };
}

/** 메모리 세션 저장소를 쓰는 조회 기록 세션 미들웨어 */
export function memorySession(): RequestHandler {
  return session({
    secret: "test-session-secret",
    resave: false,
    saveUninitialized: false,
    cookie: { path: "/api" },
  });
}

export interface TestAppOptions {
  /** 정책 카탈로그. 생략하면 fixture로 in-memory 카탈로그를 만든다. */
  catalog?: PolicyCatalog;
  /** in-memory 정책 카탈로그의 데이터. catalog를 주면 쓰지 않는다. */
  fixture?: PolicyFixture;
  /** 조회 기록 Service와 세션 미들웨어. 생략하면 in-memory 구현을 쓴다. */
  history?: Partial<{ useCase: AssessmentHistory; session: RequestHandler }>;
  checkConnections?: () => Promise<ConnectionHealth>;
  logger?: Logger;
  /** 유지보수 실행 Service. 생략하면 어떤 실행도 찾지 못한다. */
  maintenanceRuns?: MaintenanceRuns;
  /** 시연용 유지보수 실행 조회. 생략하면 실행이 하나도 없다. */
  maintenanceRunViews?: MaintenanceRunViews;
  /** 판정 세션 저장소. 생략하면 앱마다 새 in-memory 저장소를 쓴다. */
  sessions?: JudgementSessionRepository;
  /** 약 사진을 읽는 AI. 주지 않으면 AI 서버를 쓸 수 없는 상태다. */
  photoReader?: PhotoReader;
  /** 계정 저장소. 생략하면 앱마다 새 in-memory 저장소를 쓴다. */
  accountRepository?: AccountRepository;
  /** 판정 세션의 만료를 판단할 현재 시각 */
  now?: () => Date;
}

/** HTTP 테스트용 앱. 운영 조립과 같은 Service를 in-memory 저장소로 조립한다. */
export function createTestApp({
  fixture,
  logger = silentLogger,
  catalog = inMemoryPolicyCatalog(fixture, { logger }),
  history = {},
  checkConnections = async () => ({ mysql: "ok", harness: "ok" }),
  sessions = inMemoryJudgementSessions(),
  maintenanceRunViews = createMaintenanceRunViews({
    listRecent: async () => [],
    find: async () => null,
  }),
  maintenanceRuns = {
    sync: async () => fail("maintenance_run_not_found"),
    start: async () => fail("maintenance_harness_unavailable"),
  },
  photoReader = async () => {
    throw new PhotoReadError(503);
  },
  accountRepository = inMemoryAccounts(),
  now,
}: TestAppOptions = {}) {
  const useCase =
    history.useCase ??
    createAssessmentHistory(saveOnlyHistoryRepository(), undefined, logger);
  return createApp({
    internalToken: testInternalToken,
    accounts: createAccounts(accountRepository),
    checkConnections,
    catalog,
    searchByPhoto: createSearchByPhoto(photoReader, catalog),
    maintenanceRuns,
    maintenanceRunViews,
    assess: createAssessment({
      catalog,
      history: useCase,
      sessions,
      logger,
      now,
    }),
    assessmentHistory: {
      useCase,
      session: history.session ?? memorySession(),
    },
    logger,
  });
}
