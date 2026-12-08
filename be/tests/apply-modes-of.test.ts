import { expect, test } from "vitest";
import { applyModesOf } from "../src/repositories/maintenance-run-view.js";

const source = (...modes: unknown[]) => ({
  source_id: "s",
  findings: modes.map((apply_mode) => ({ kind: "VALUE_CHANGED", apply_mode })),
});

test("반영 방식은 출처를 가로질러 모아 고정 순서로, 중복 없이 돌려준다", () => {
  const json = {
    sources: [
      source("CODE_PATCH", "DATA"),
      source("DATA", null, "CODE_REQUIRED"),
    ],
  };

  expect(applyModesOf(json)).toEqual(["DATA", "CODE_REQUIRED", "CODE_PATCH"]);
});

test("점검 내역이 없거나 모양이 틀리면 빈 배열이고 아는 값만 남긴다", () => {
  expect(applyModesOf(null)).toEqual([]);
  expect(applyModesOf({ sources: "x" })).toEqual([]);
  expect(
    applyModesOf({ sources: [null, { findings: 3 }, source("UNKNOWN")] })
  ).toEqual([]);
});
