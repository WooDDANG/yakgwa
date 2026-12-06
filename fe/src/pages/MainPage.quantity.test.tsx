import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { jsonResponse, onApi, requestsTo } from "../test/apiMock";
import { assessmentResult, tylenolEr } from "../test/assessmentFixtures";
import { renderApp, searchFor, tylenol } from "../test/render";

function paracetamolResult(
  total: string | null,
  knownSubtotal: string,
  erAmount: string | null
) {
  const contributions = [
    { medicationId: tylenol.medicationId, amount: "5000", unit: "mg" },
    { medicationId: tylenolEr.medicationId, amount: erAmount, unit: "mg" },
  ];
  const [first, second] = assessmentResult().medications;
  return assessmentResult({
    medications: [
      {
        ...first,
        status: "NO_RESTRICTION_FOUND",
        displayLabel: "확인 범위 내 제한 미발견",
      },
      {
        ...second,
        medicationId: tylenolEr.medicationId,
        productName: tylenolEr.productName,
      },
    ],
    ingredientTotals: [
      {
        whoInn: "paracetamol",
        amount: total,
        unit: "mg",
        knownSubtotal,
        contributions,
      },
    ],
    ingredientDecisions: [
      {
        ruleId: "jp-paracetamol-limit",
        whoInn: "paracetamol",
        status: total === null ? "UNKNOWN" : "APPROVAL_REQUIRED",
        displayLabel: total === null ? "판단 보류" : "사전 승인·서류 필요",
        maximum: "15000",
        unit: "mg",
        knownSubtotal,
        contributions,
      },
    ],
  });
}

async function addBothParacetamolProducts() {
  onApi("GET /api/medications", () =>
    jsonResponse({ medications: [tylenol, tylenolEr] })
  );
  renderApp();
  await screen.findByRole("combobox", { name: "도착 국가" });
  for (const name of [tylenol.productName, tylenolEr.productName]) {
    searchFor("타이레놀");
    fireEvent.click(
      await screen.findByRole("option", { name: `${name} 추가` })
    );
  }
}

// 판정 요청 수량 계약(1 이상 Number.MAX_SAFE_INTEGER 이하의 정수)과 같은 범위 안내
const quantityGuide =
  "수량은 1 이상 9,007,199,254,740,991 이하의 정수로 입력하거나 비워 두세요.";

function quantityInput(productName: string) {
  return screen.getByRole("spinbutton", {
    name: `${productName} 수량`,
  }) as HTMLInputElement;
}

function setQuantity(productName: string, value: string) {
  fireEvent.change(quantityInput(productName), { target: { value } });
}

test("같은 성분의 두 약에 수량을 넣어 다시 조회하면 바뀐 수량으로 성분 합계와 품목별 기여량을 보여 준다", async () => {
  onApi("POST /api/assessments", ({ body }) => {
    const [, er] = (body as { medications: { quantity?: number }[] })
      .medications;
    return jsonResponse(
      er?.quantity === undefined
        ? paracetamolResult(null, "5000", null)
        : paracetamolResult("18000", "18000", "13000")
    );
  });
  await addBothParacetamolProducts();

  // 첫 조회: 한 약에만 수량을 넣으면 그 약만 수량과 단위를 보낸다.
  setQuantity(tylenol.productName, "10");
  fireEvent.click(screen.getByRole("button", { name: "조회" }));

  let totals = await screen.findByRole("region", { name: "성분별 합계" });
  expect(requestsTo("POST /api/assessments")[0].body).toEqual({
    destination: "JP",
    medications: [
      { medicationId: tylenol.medicationId, quantity: 10, unit: "tablet" },
      { medicationId: tylenolEr.medicationId },
    ],
  });
  let paracetamol = within(totals).getByRole("listitem", {
    name: "paracetamol",
  });
  expect(paracetamol.textContent).toContain("총량 확정 불가");
  expect(paracetamol.textContent).toContain("확인된 소계 5000 mg");
  expect(paracetamol.textContent).toContain(`${tylenol.productName} 5000 mg`);
  expect(paracetamol.textContent).toContain(
    `${tylenolEr.productName} 함량 확인 불가`
  );
  expect(within(paracetamol).getByText("판단 보류")).toBeTruthy();
  expect(paracetamol.textContent).toContain("기준 15000 mg");

  // 돌아가서 다른 약의 수량을 넣고 다시 조회하면 바뀐 수량으로 다시 계산한다.
  fireEvent.click(screen.getByRole("button", { name: "약 목록으로 돌아가기" }));
  expect(quantityInput(tylenol.productName).value).toBe("10");
  setQuantity(tylenolEr.productName, "20");
  fireEvent.click(screen.getByRole("button", { name: "조회" }));

  totals = await screen.findByRole("region", { name: "성분별 합계" });
  expect(requestsTo("POST /api/assessments")[1].body).toEqual({
    destination: "JP",
    medications: [
      { medicationId: tylenol.medicationId, quantity: 10, unit: "tablet" },
      { medicationId: tylenolEr.medicationId, quantity: 20, unit: "tablet" },
    ],
  });
  paracetamol = within(totals).getByRole("listitem", { name: "paracetamol" });
  expect(paracetamol.textContent).toContain("총량 18000 mg");
  expect(paracetamol.textContent).not.toContain("확인된 소계");
  expect(paracetamol.textContent).toContain(
    `${tylenolEr.productName} 13000 mg`
  );
  expect(within(paracetamol).getByText("사전 승인·서류 필요")).toBeTruthy();
});

test("수량이 양의 정수가 아니면 판정을 요청하지 않고 안내한다", async () => {
  await addBothParacetamolProducts();

  setQuantity(tylenol.productName, "1.5");
  fireEvent.click(screen.getByRole("button", { name: "조회" }));

  expect(screen.getByText(quantityGuide)).toBeTruthy();
  expect(requestsTo("POST /api/assessments")).toHaveLength(0);
});

test("수량이 Number.MAX_SAFE_INTEGER를 넘으면 판정을 요청하지 않고 수량 범위를 안내한다", async () => {
  await addBothParacetamolProducts();

  setQuantity(tylenol.productName, "9007199254740992");
  fireEvent.click(screen.getByRole("button", { name: "조회" }));

  expect(screen.getByText(quantityGuide)).toBeTruthy();
  expect(requestsTo("POST /api/assessments")).toHaveLength(0);
});

test("수량이 Number.MAX_SAFE_INTEGER와 같으면 그 수량으로 판정을 요청한다", async () => {
  onApi("POST /api/assessments", () =>
    jsonResponse(paracetamolResult(null, "5000", null))
  );
  await addBothParacetamolProducts();

  setQuantity(tylenol.productName, "9007199254740991");
  fireEvent.click(screen.getByRole("button", { name: "조회" }));

  await screen.findByRole("region", { name: "성분별 합계" });
  expect(requestsTo("POST /api/assessments")[0].body).toEqual({
    destination: "JP",
    medications: [
      {
        medicationId: tylenol.medicationId,
        quantity: 9007199254740991,
        unit: "tablet",
      },
      { medicationId: tylenolEr.medicationId },
    ],
  });
});
