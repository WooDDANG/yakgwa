import type { RequestHandler } from "express";
import session from "express-session";
import { createApp } from "../../src/app.js";
import { silentLogger, type Logger } from "../../src/config/logger.js";
import { createAssessment } from "../../src/services/assessment.js";
import {
  createAssessmentHistory,
  type AssessmentHistory,
  type AssessmentHistoryRepository,
} from "../../src/services/assessment-history.js";
import type { ConnectionHealth } from "../../src/services/connection-health.js";
import type { PolicyCatalog } from "../../src/services/policy-catalog.js";
import { inMemoryPolicyCatalog, type PolicyFixture } from "./policy-catalog.js";

export const testInternalToken = "test-token";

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
  checkConnections?: () => Promise<ConnectionHealth>;
  logger?: Logger;
}

/** HTTP 테스트용 앱. 운영 조립과 같은 Service를 in-memory 저장소로 조립한다. */
export function createTestApp({
  fixture,
  logger = silentLogger,
  catalog = inMemoryPolicyCatalog(fixture, { logger }),
  history = {},
  checkConnections = async () => ({ mysql: "ok", harness: "ok" }),
}: TestAppOptions = {}) {
  const useCase =
    history.useCase ??
    createAssessmentHistory(saveOnlyHistoryRepository(), undefined, logger);
  return createApp({
    internalToken: testInternalToken,
    checkConnections,
    catalog,
    assess: createAssessment(catalog, useCase, logger),
    assessmentHistory: {
      useCase,
      session: history.session ?? memorySession(),
    },
    logger,
  });
}
