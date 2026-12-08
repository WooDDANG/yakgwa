import { describe, expect, test } from "vitest";
import {
  expectCases,
  memoryBackend,
  runCases,
  uvAvailable,
} from "./support/maintenance-e2e.js";

// #364의 ⑥ BE 구간(메모리 저장소 판). 공용 코드와 설명은 support/maintenance-e2e.ts에 있다.
// MySQL 판은 maintenance-e2e-mysql.test.ts다.

describe.skipIf(!uvAvailable)(
  "BE 구간: AI 보관본 재생을 BE가 시작·저장한다",
  () => {
    test("메모리 저장소: 알림을 받아 저장하고 승인 가능한 수정안을 남긴다", async () => {
      expectCases(await runCases(memoryBackend, { notificationCut: false }));
    }, 120_000);

    test("메모리 저장소: 알림을 끊어도 조회로 따라잡아 같은 결과를 저장한다", async () => {
      const cut = await runCases(memoryBackend, { notificationCut: true });
      expectCases(cut);
      const notified = await runCases(memoryBackend, {
        notificationCut: false,
      });
      expect(cut.changed.proposal!.patch).toBe(
        notified.changed.proposal!.patch
      );
    }, 240_000);
  }
);
