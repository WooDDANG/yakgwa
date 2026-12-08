import { describe, expect, test } from "vitest";
import {
  expectCases,
  mysqlBackend,
  runCases,
  uvAvailable,
} from "./support/maintenance-e2e.js";
import { withTestPrisma } from "./support/mysql.js";

// #364의 ⑥ BE 구간(MySQL 판). 공용 코드와 설명은 support/maintenance-e2e.ts에 있다.
const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!uvAvailable)(
  "BE 구간: AI 보관본 재생을 BE가 시작·저장한다",
  () => {
    test.skipIf(!databaseUrl)(
      "MySQL: 알림을 받아 저장하고, 알림을 끊어도 조회로 따라잡아 같은 결과를 저장한다",
      async () => {
        await withTestPrisma(async (db) => {
          const notified = await runCases((sha) => mysqlBackend(db, sha), {
            notificationCut: false,
          });
          expectCases(notified);
          const cut = await runCases((sha) => mysqlBackend(db, sha), {
            notificationCut: true,
          });
          expectCases(cut);
          expect(cut.changed.proposal!.patch).toBe(
            notified.changed.proposal!.patch
          );
        });
      },
      240_000
    );
  }
);
