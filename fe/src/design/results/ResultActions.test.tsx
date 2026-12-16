import { createReport } from "./export/report";
import { createWorkbook } from "./export/excel";
import { readFileSync } from "node:fs";
import { vi, test, expect } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ResultActions from "./ResultActions";
import type { DemoPass } from "../model/types";

const pass: DemoPass = {
  id: "test",
  createdAt: "2026-12-16T16:00:00Z",
  trip: {
    origin: "KR",
    destination: "JP",
    purpose: "",
    mode: "detailed",
    stayDays: 0,
    startDate: "",
    items: [{ medicationId: "0", quantity: "10", unit: "정" }],
  },
  medications: Array.from({ length: 4 }, (_, i) => ({
    id: String(i),
    name:
      i === 0 ? "긴 이름의 예시 의약품 (성분명) 100밀리그램" : "조회 예시 " + i,
    status: i === 0 ? "UNKNOWN" : "NO_RESTRICTION_FOUND",
    ingredient: "예시 성분",
    unit: "정",
    displayLabel: i === 0 ? "판단 보류" : "확인 범위 내 제한 미발견",
    reason: "조회된 기준에 따른 판정 사유입니다.",
    nextAction: "출국 전 최신 공식 안내를 확인하세요.",
    evidence: [],
  })),
};

test("한국 시간 조회일과 전체 약품의 화면 분류를 저장한다", () => {
  const d = createReport(pass, "guest");
  expect(d.date).toBe("2026-12-17");
  expect(d.counts.map((c) => c.count)).toEqual([0, 1, 3]);
  expect(d.rows[0]).toMatchObject({ decision: "판단 보류", quantity: "10정" });
  expect(d.rows[1].quantity).toBe("미입력");
  expect(d.filename).toBe("약과_한국_일본_반입조회_2026-12-17");
});
test("결과와 근거 시트를 분리하고 출처 링크와 상태별 집계값을 보존한다", async () => {
  const report = createReport(pass, "guest");
  report.sources.push({ title: "공식 출처", url: "https://example.org/" });
  const book = createWorkbook(report);
  expect(book.worksheets.map((s) => s.name)).toEqual([
    "조회 결과",
    "판정 근거",
  ]);
  const [main, details] = book.worksheets;
  expect(main.getCell("F4").result).toBe(1);
  expect(main.getCell("H4").result).toBe(3);
  expect(details.getCell("C8").hyperlink).toBe("https://example.org/");
  expect((await book.xlsx.writeBuffer()).byteLength).toBeGreaterThan(1000);
});

test.each([
  ["PDF", "pdf", "application/pdf"],
  [
    "EXCEL",
    "xlsx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ],
])(
  "%s 저장은 조회일이 포함된 파일을 생성한다",
  async (label, ext, mime) => {
    vi.stubGlobal("fetch", async (url: string) => {
      const file = url.endsWith(".png")
        ? "public/images/design/yakgwa-logo.png"
        : "node_modules/@expo-google-fonts/noto-sans-kr/" +
          (url.includes("700Bold")
            ? "700Bold/NotoSansKR_700Bold.ttf"
            : "400Regular/NotoSansKR_400Regular.ttf");
      return {
        ok: true,
        blob: async () =>
          new Blob([new Uint8Array(readFileSync(file))], {
            type: url.endsWith(".png") ? "image/png" : "font/ttf",
          }),
      };
    });
    const capture = vi.fn((_blob: Blob) => "blob:report");
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = capture;
        static revokeObjectURL = vi.fn();
      }
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    render(<ResultActions result={pass} session="guest" onRepeat={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "파일로 저장하기" }));
    fireEvent.click(screen.getByRole("button", { name: label + "로 저장" }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1), {
      timeout: 8000,
    });
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe(
      "약과_한국_일본_반입조회_2026-12-17." + ext
    );
    const file = capture.mock.calls[0][0];
    expect(file.type).toBe(mime);
    expect(file.size).toBeGreaterThan(1000);
  },
  12000
);
