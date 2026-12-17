import ExcelJS from "exceljs";
import type { Report } from "./report";

const navy = "172C4B",
  blue = "315886",
  pale = "EEF4FB",
  white = "FFFFFF";
function sheet(
  book: ExcelJS.Workbook,
  name: string,
  widths: number[],
  title: string
) {
  const ws = book.addWorksheet(name, {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9,
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });
  ws.columns = widths.map((width) => ({ width }));
  function row(
    values: ExcelJS.CellValue[],
    bg = white,
    color = navy,
    bold = false,
    spans: number[] = []
  ) {
    const r = ws.addRow([]);
    let col = 1,
      lines = 1;
    values.forEach((value, index) => {
      const span = spans[index] ?? 1;
      if (span > 1) ws.mergeCells(r.number, col, r.number, col + span - 1);
      const c = r.getCell(col);
      c.value = value;
      c.font = {
        name: "맑은 고딕",
        size: r.number === 1 ? 16 : 10,
        bold,
        color: { argb: "FF" + color },
      };
      c.alignment = { vertical: "middle", wrapText: true, indent: 1 };
      c.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF" + bg },
      };
      c.border = { bottom: { style: "thin", color: { argb: "FFD5E1EE" } } };
      const width = widths
        .slice(col - 1, col - 1 + span)
        .reduce((a, b) => a + b, 0);
      lines = Math.max(
        lines,
        c.text
          .split("\n")
          .reduce(
            (n, t) => n + Math.max(1, Math.ceil((t.length * 2) / (width - 3))),
            0
          )
      );
      col += span;
    });
    r.height = Math.min(
      409,
      Math.max(r.number === 1 ? 40 : 27, lines * 16 + 10)
    );
    return r;
  }
  function section(text: string) {
    row([text], navy, white, true, [widths.length]);
  }
  function note(label: string, text: string) {
    row([label, text], pale, blue, false, [1, widths.length - 1]);
  }
  section("약과   /   " + title);
  return { ws, row, section, note };
}
export function createWorkbook(d: Report) {
  const book = new ExcelJS.Workbook();
  book.creator = "약과";
  const main = sheet(
    book,
    "조회 결과",
    [12, 34, 15, 15, 25, 38, 40, 36],
    d.title
  );
  main.row(
    [
      "출발지",
      d.origin.name,
      "도착지",
      d.destination.name,
      "검색 방식",
      "상세 검색",
      "조회일 (KST)",
      d.date,
    ],
    pale,
    blue,
    true
  );
  main.row([
    "조회 구분",
    d.member,
    "검토일",
    d.reviewed,
    "정책 버전",
    d.versions[0][1],
    "품목 데이터",
    d.versions[1][1],
  ]);
  const first = 6,
    last = first + d.rows.length - 1;
  main.row(
    [
      "전체",
      { formula: "COUNTA(B6:B" + last + ")", result: d.rows.length },
      ...d.counts.flatMap(({ label, count }, i) => [
        label,
        {
          formula: "COUNTIF($D$6:$D$" + last + "," + ["C", "E", "G"][i] + "4)",
          result: count,
        },
      ]),
    ],
    pale,
    blue,
    true
  );
  main.row(
    [
      "약 봉투",
      "품목명 및 성분",
      "소지 개수",
      "표시 구분",
      "판정",
      "판정 사유",
      "행동 추천",
      "필요 절차",
    ],
    blue,
    white,
    true
  );
  main.ws.views = [{ state: "frozen", ySplit: 5, showGridLines: false }];
  main.ws.pageSetup.printTitlesRow = "1:5";
  d.rows.forEach((r, i) => {
    const row = main.row(
      [
        i + 1,
        [r.name, r.ingredient].filter(Boolean).join("\n"),
        r.quantity,
        r.label,
        r.decision,
        r.reason,
        r.action,
        r.procedure,
      ],
      i % 2 ? pale : white
    );
    const cell = row.getCell(4);
    cell.font = {
      ...cell.font,
      bold: true,
      color: {
        argb:
          "FF" +
          {
            PROHIBITED: "BF422A",
            APPROVAL_REQUIRED: "2465A7",
            NO_RESTRICTION_FOUND: "485B71",
          }[r.group],
      },
    };
  });
  main.ws.autoFilter = "A5:H" + last;
  main.section("적용 범위와 판정 한계");
  d.scope.forEach(([label, text]) => main.note(label, text));
  main.section("정책 및 품목 데이터");
  d.versions.forEach(([label, text]) => main.note(label, text));
  main.note("안내", d.disclaimer + " " + d.legal);
  const details = sheet(
    book,
    "판정 근거",
    [16, 42, 100],
    d.destination.name + " 반입 조회의 판정 근거와 공식 출처"
  );
  details.section("약품별 상세 판정 사유");
  d.rows.forEach((r, i) =>
    details.row([i + 1, r.name, r.detail], i % 2 ? pale : white)
  );
  details.section("판정에 참고한 공식 출처");
  d.sources.forEach(({ title, url }, i) => {
    const cell = details
      .row(
        [i + 1, title, url ? { text: url, hyperlink: url } : "링크 미제공"],
        i % 2 ? pale : white
      )
      .getCell(3);
    if (url)
      cell.font = {
        ...cell.font,
        underline: true,
        color: { argb: "FF245D99" },
      };
  });
  if (!d.sources.length) details.note("안내", "제공된 공식 출처가 없습니다.");
  details.note("안내", d.disclaimer + " " + d.legal);
  return book;
}
export async function renderReport(report: Report) {
  const buffer = await createWorkbook(report).xlsx.writeBuffer();
  return new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
