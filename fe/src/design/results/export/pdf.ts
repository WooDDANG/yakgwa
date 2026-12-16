import pdfMake from "pdfmake/build/pdfmake";
import type {
  Content,
  TDocumentDefinitions,
  TableCell,
} from "pdfmake/interfaces";
import regular from "@expo-google-fonts/noto-sans-kr/400Regular/NotoSansKR_400Regular.ttf?url";
import bold from "@expo-google-fonts/noto-sans-kr/700Bold/NotoSansKR_700Bold.ttf?url";
import type { Report } from "./report";

const navy = "#162D4B",
  blue = "#315D90",
  muted = "#54677F",
  pale = "#EEF4FB";
function table(
  widths: (string | number)[],
  body: TableCell[][],
  tint?: string
): Content {
  return {
    table: { widths, body },
    layout: {
      vLineWidth: () => 0,
      hLineWidth: () => 0.5,
      hLineColor: () => "#D1DEEB",
      paddingTop: () => 5,
      paddingBottom: () => 5,
      paddingLeft: () => 6,
      paddingRight: () => 6,
      fillColor: () => tint || null,
    },
  };
}
function heading(text: string): Content {
  return { text, fontSize: 12, bold: true, margin: [0, 12, 0, 5] };
}
export function pdfDefinition(d: Report, logo: string): TDocumentDefinitions {
  const cards = d.rows.map((r, i): Content => {
    const [color, fillColor] = {
      PROHIBITED: ["#BF422A", "#FFF1ED"],
      APPROVAL_REQUIRED: [blue, pale],
      NO_RESTRICTION_FOUND: [muted, "#F2F4F6"],
    }[r.group];
    return table(
      [163, "*"],
      [
        [
          {
            fillColor,
            stack: [
              {
                text:
                  "약 봉투 " +
                  String(i + 1).padStart(2, "0") +
                  "    /    " +
                  r.quantity,
                color,
                bold: true,
              },
              { text: r.name, fontSize: 11, bold: true, margin: [0, 9, 0, 2] },
              { text: r.ingredient, color: muted, fontSize: 8 },
              { text: r.decision, color, bold: true, margin: [0, 6, 0, 0] },
            ],
          },
          {
            stack: [
              table(
                [46, "*"],
                [
                  ["판정 사유", r.reason],
                  ["행동 추천", r.action],
                  ["필요 절차", r.procedure],
                ].map(([label, value]) => [
                  { text: label, color: blue, bold: true },
                  value,
                ])
              ),
            ],
          },
        ],
      ]
    );
  });
  return {
    info: { title: d.title, author: "약과" },
    pageSize: "A4",
    pageMargins: [32, 48, 32, 61],
    defaultStyle: { font: "Noto", fontSize: 9, lineHeight: 1.16, color: navy },
    header: {
      margin: [32, 19, 32, 0],
      columns: [
        { image: logo, width: 80 },
        {
          text: "조회일    " + d.date + "  (KST)",
          alignment: "right",
          color: muted,
        },
      ],
    },
    footer: (page, total) => ({
      margin: [32, 6, 32, 0],
      columns: [
        {
          stack: [
            { text: d.disclaimer, bold: true, fontSize: 8 },
            { text: d.legal, color: muted, fontSize: 8 },
          ],
        },
        { width: 43, text: page + " / " + total, alignment: "right" },
      ],
    }),
    content: [
      {
        columns: [
          { text: d.title, fontSize: 19, bold: true, width: "*" },
          {
            text: d.member + " 조회",
            width: "auto",
            color: muted,
            margin: [0, 6, 0, 0],
          },
        ],
        margin: [0, 0, 0, 10],
      },
      table(
        ["*", "*", "*", "*"],
        [
          [
            [d.origin.code3, d.origin.name],
            [d.destination.code3, d.destination.name],
            ["검색 방식", "상세 검색"],
            ["정책 검토일", d.reviewed],
          ].map(([label, value]) => ({
            stack: [
              { text: label, fontSize: 8, color: muted },
              { text: value, bold: true, fontSize: 11 },
            ],
          })),
        ],
        pale
      ),
      {
        columns: [
          { text: "약 봉투 " + d.rows.length + "개", bold: true },
          ...d.counts.map(({ label, count }, i) => ({
            text: label + "   " + count + "종",
            color: ["#BF422A", blue, muted][i],
            alignment: "right" as const,
            bold: true,
          })),
        ],
        margin: [0, 12, 0, 9],
      },
      ...cards,
      {
        text: "판정 범위와 검토 한계, 공식 출처는 뒤쪽의 판정 근거를 함께 확인하세요.",
        background: "#FFF3E8",
        color: "#954628",
        margin: [0, 12, 0, 0],
      },
      {
        text: "판정 근거와 공식 출처",
        fontSize: 19,
        bold: true,
        pageBreak: "before",
      },
      heading("약품별 상세 판정 사유"),
      table(
        [142, "*"],
        d.rows.map((r, i) => [
          { text: i + 1 + ".  " + r.name, bold: true },
          r.detail,
        ])
      ),
      heading("적용 범위와 판정 한계"),
      table(
        [62, "*"],
        d.scope.map(([label, text]) => [
          { text: label, color: blue, bold: true },
          text,
        ]),
        pale
      ),
      heading("판정에 참고한 공식 출처"),
      d.sources.length
        ? table(
            [22, "*"],
            d.sources.map(({ title, url }, i) => [
              String(i + 1),
              url
                ? {
                    text: title,
                    color: blue,
                    link: url,
                    decoration: "underline",
                  }
                : title,
            ])
          )
        : { text: "제공된 공식 출처가 없습니다." },
      heading("정책 및 품목 데이터"),
      table([65, "*"], d.versions, pale),
    ],
  };
}

async function dataUrl(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("PDF 리소스를 불러오지 못했습니다.");
  const blob = await response.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
export async function renderReport(d: Report) {
  const [normal, strong, logo] = await Promise.all([
    dataUrl(regular),
    dataUrl(bold),
    dataUrl("/images/design/yakgwa-logo.png"),
  ]);
  const pdf = pdfMake.createPdf(
    pdfDefinition(d, logo),
    undefined,
    { Noto: { normal: "regular.ttf", bold: "bold.ttf" } },
    { "regular.ttf": normal.split(",")[1], "bold.ttf": strong.split(",")[1] }
  );
  return new Promise<Blob>((resolve) => pdf.getBlob(resolve));
}
