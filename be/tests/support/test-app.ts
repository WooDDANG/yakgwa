import type { RequestHandler } from "express";
import session from "express-session";
import { createApp } from "../../src/app.js";
import { silentLogger, type Logger } from "../../src/config/logger.js";
import type { AssessmentInput } from "../../src/entity/assessment.js";
import type { AssessmentSnapshot } from "../../src/entity/assessment-history.js";
import {
  createAssessment,
  type Assess,
} from "../../src/services/assessment.js";
import {
  createAssessmentHistory,
  type AssessmentHistory,
  type AssessmentHistoryRepository,
} from "../../src/services/assessment-history.js";
import type { ConnectionHealth } from "../../src/services/connection-health.js";
import type { PolicyCatalog } from "../../src/services/policy-catalog.js";
import { inMemoryPolicyCatalog, type PolicyFixture } from "./policy-catalog.js";

export const testInternalToken = "test-token";

/** 조회 기록 저장소의 in-memory 구현. MySQL 저장소와 같은 정렬·커서·삭제 규칙을 따른다. */
export function inMemoryHistoryRepository(): AssessmentHistoryRepository {
  const records: {
    sessionId: string;
    input: AssessmentInput;
    snapshot: AssessmentSnapshot;
    deleted: boolean;
  }[] = [];
  const newestFirst = (
    a: { snapshot: AssessmentSnapshot },
    b: { snapshot: AssessmentSnapshot }
  ) =>
    b.snapshot.assessedAt.localeCompare(a.snapshot.assessedAt) ||
    b.snapshot.historyId.localeCompare(a.snapshot.historyId);
  const visible = (sessionId: string) =>
    records.filter(
      (record) => record.sessionId === sessionId && !record.deleted
    );

  return {
    async save(sessionId, input, snapshot) {
      records.push({ sessionId, input, snapshot, deleted: false });
    },
    async list(sessionId, limit, after) {
      return visible(sessionId)
        .sort(newestFirst)
        .filter(
          ({ snapshot }) =>
            !after ||
            snapshot.assessedAt < after.assessedAt ||
            (snapshot.assessedAt === after.assessedAt &&
              snapshot.historyId < after.historyId)
        )
        .slice(0, limit)
        .map(({ snapshot }) => snapshot);
    },
    async remove(sessionId, historyId) {
      const record = visible(sessionId).find(
        ({ snapshot }) => snapshot.historyId === historyId
      );
      if (record) record.deleted = true;
      return record !== undefined;
    },
    async find(sessionId, historyId) {
      const record = visible(sessionId).find(
        ({ snapshot }) => snapshot.historyId === historyId
      );
      return record ? { snapshot: record.snapshot, input: record.input } : null;
    },
  };
}

/** 메모리 세션 저장소를 쓰는 조회 기록 세션 미들웨어 */
export function memorySession(): RequestHandler {
  return session({
    secret: "test-session-secret",
    resave: false,
    saveUninitialized: false,
    cookie: { path: "/api/assessments" },
  });
}

export interface TestAppOptions {
  /** 정책 카탈로그. 생략하면 fixture로 in-memory 카탈로그를 만든다. */
  catalog?: PolicyCatalog;
  /** in-memory 정책 카탈로그의 데이터. catalog를 주면 쓰지 않는다. */
  fixture?: PolicyFixture;
  /** 조회 기록 Service와 세션 미들웨어. 생략하면 in-memory 구현을 쓴다. */
  history?: Partial<{ useCase: AssessmentHistory; session: RequestHandler }>;
  /** 판정 Service. 생략하면 카탈로그와 조회 기록으로 조립한다. */
  assess?: Assess;
  checkConnections?: () => Promise<ConnectionHealth>;
  logger?: Logger;
  trustProxyHops?: number;
}

/** HTTP 테스트용 앱. 운영 조립과 같은 Service를 in-memory 저장소로 조립한다. */
export function createTestApp({
  fixture,
  logger = silentLogger,
  catalog = inMemoryPolicyCatalog(fixture, { logger }),
  history = {},
  assess,
  checkConnections = async () => ({ mysql: "ok", harness: "ok" }),
  trustProxyHops,
}: TestAppOptions = {}) {
  const useCase =
    history.useCase ??
    createAssessmentHistory(inMemoryHistoryRepository(), undefined, logger);
  return createApp({
    internalToken: testInternalToken,
    checkConnections,
    catalog,
    assess: assess ?? createAssessment(catalog, useCase, logger),
    assessmentHistory: {
      useCase,
      session: history.session ?? memorySession(),
    },
    logger,
    trustProxyHops,
  });
}
