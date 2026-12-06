import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { jsonResponse, onApi, requestsTo } from "../test/apiMock";
import { renderApp, searchFor, tylenol } from "../test/render";

const jpEvidence = {
  url: "https://www.mhlw.go.jp/medicines",
  locator: "2항",
  authority: "MHLW",
  checkedOn: "2026-12-04",
};

const tylenolDetail = {
  ...tylenol,
  policyVersion: "2026.12.04",
  reviewedOn: "2026-12-04",
  disclaimer: "본 결과는 참고용이며 공식 통관 허가를 보장하지 않습니다.",
  medicationClass: "OTC",
  approvedDosage: "1회 1~2정, 1일 3~4회",
  countrySummaries: {
    noRestrictionOrConditional: [
      {
        countryCode: "JP",
        countryName: "일본",
        status: "APPROVAL_REQUIRED",
        displayLabel: "사전 승인·서류 필요",
        summary: "2개월분을 넘으면 사전 확인 서류가 필요합니다.",
        conditions: [],
        evidence: [jpEvidence],
      },
    ],
    restricted: [
      {
        countryCode: "SG",
        countryName: "싱가포르",
        status: "PROHIBITED",
        displayLabel: "반입 금지",
        reason: "지정 성분은 반입할 수 없습니다.",
        conditions: [],
        evidence: [],
      },
    ],
    undetermined: [
      {
        countryCode: "TH",
        countryName: "태국",
        status: "UNKNOWN",
        displayLabel: "판단 보류",
        summary: "확인된 공식 근거가 없습니다.",
        conditions: [],
        evidence: [],
      },
    ],
  },
  recentUpdates: [
    {
      updatedAt: "2026-12-04",
      countryCode: "JP",
      summary: "후생노동성 반입 기준 검토 반영",
      sourceAuthority: "MHLW",
      sourceUrl: "https://www.mhlw.go.jp/medicines",
    },
  ],
};

async function openDetails() {
  onApi("GET /api/medications", () => jsonResponse({ medications: [tylenol] }));
  renderApp();
  searchFor("타이레놀");
  fireEvent.click(
    await screen.findByRole("option", { name: "타이레놀정500밀리그램 추가" })
  );
  fireEvent.click(
    screen.getByRole("button", { name: "타이레놀정500밀리그램 상세보기" })
  );
  return screen.getByRole("dialog", { name: "의약품 상세보기" });
}

test("상세보기는 약 상세 API로 기본 정보, 국가별 반입 요약, 최근 업데이트를 보여 준다", async () => {
  onApi("GET /api/medications/:medicationId", () =>
    jsonResponse(tylenolDetail)
  );
  const dialog = await openDetails();

  const [request] = requestsTo("GET /api/medications/:medicationId");
  expect(request.params.medicationId).toBe(tylenol.medicationId);

  expect(await within(dialog).findByText("1회 1~2정, 1일 3~4회")).toBeTruthy();
  expect(within(dialog).getByText("일반의약품")).toBeTruthy();
  expect(within(dialog).getByText("해열진통제")).toBeTruthy();
  expect(within(dialog).getByText("paracetamol 500mg/tablet")).toBeTruthy();

  const allowed = within(dialog).getByRole("region", {
    name: "확인 범위 내 제한 미발견·조건부",
  });
  expect(allowed.textContent).toContain("일본");
  expect(allowed.textContent).toContain("사전 승인·서류 필요");
  expect(allowed.textContent).toContain(
    "2개월분을 넘으면 사전 확인 서류가 필요합니다."
  );
  expect(
    within(allowed).getByRole("link", { name: /MHLW/ }).getAttribute("href")
  ).toBe("https://www.mhlw.go.jp/medicines");

  const restricted = within(dialog).getByRole("region", { name: "제한" });
  expect(restricted.textContent).toContain("싱가포르");
  expect(within(restricted).getByText("반입 금지")).toBeTruthy();
  expect(restricted.textContent).toContain("지정 성분은 반입할 수 없습니다.");

  const undetermined = within(dialog).getByRole("region", {
    name: "판단 보류",
  });
  expect(undetermined.textContent).toContain("태국");

  const updates = within(dialog).getByRole("region", { name: "최근 업데이트" });
  expect(updates.textContent).toContain("2026-12-04");
  expect(updates.textContent).toContain("일본");
  expect(updates.textContent).toContain("후생노동성 반입 기준 검토 반영");
  expect(
    within(updates).getByRole("link", { name: /MHLW/ }).getAttribute("href")
  ).toBe("https://www.mhlw.go.jp/medicines");

  expect(dialog.textContent).toContain("정책 버전 2026.12.04");
  expect(dialog.textContent).toContain(
    "본 결과는 참고용이며 공식 통관 허가를 보장하지 않습니다."
  );
});

test("상세 정보를 찾을 수 없으면(404) 모달에서 안내한다", async () => {
  onApi("GET /api/medications/:medicationId", () =>
    jsonResponse({ code: "MEDICATION_NOT_FOUND" }, 404)
  );
  const dialog = await openDetails();

  expect(
    await within(dialog).findByText(
      "이 의약품의 상세 정보를 찾을 수 없어요. 검색에서 다시 골라 주세요."
    )
  ).toBeTruthy();
  expect(within(dialog).getByText("타이레놀정500밀리그램")).toBeTruthy();
  expect(
    within(dialog).getByRole("img", { name: "제품 사진 없음" })
  ).toBeTruthy();
});

test("상세보기의 국가별 그룹 제목은 '국가별 반입 요약'보다 한 단계 낮은 제목이다", async () => {
  onApi("GET /api/medications/:medicationId", () =>
    jsonResponse(tylenolDetail)
  );
  const dialog = await openDetails();

  const summary = await within(dialog).findByRole("heading", {
    name: "국가별 반입 요약",
  });
  const summaryLevel = Number(summary.tagName.slice(1));
  for (const name of [
    "확인 범위 내 제한 미발견·조건부",
    "제한",
    "판단 보류",
    "최근 업데이트",
  ]) {
    expect(
      within(dialog).getByRole("heading", { name, level: summaryLevel + 1 })
    ).toBeTruthy();
  }
});
