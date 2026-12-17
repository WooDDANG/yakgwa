import type { AssessmentRequestItem } from "../../features/assessment/types";
import {
  assessmentResult,
  historyDetail,
  historySummary,
} from "../../test/assessmentFixtures";
import { jsonResponse, onApi } from "../../test/apiMock";

// 새 디자인 화면 시험용 가짜 BE. 국가·약 검색·판정·조회 기록을 경로별로 응답한다.
// setup이 매 시험 전에 기본 응답으로 되돌리므로 시험에서 installFakeApi()를 부른다.

const countries = {
  origin: { code: "KR", code3: "KOR", name: "대한민국" },
  destinations: [
    { code: "JP", code3: "JPN", name: "일본" },
    { code: "US", code3: "USA", name: "미국" },
    { code: "TH", code3: "THA", name: "태국" },
    { code: "VN", code3: "VNM", name: "베트남" },
    { code: "GB", code3: "GBR", name: "영국" },
  ],
};

const outcomes = {
  A: ["NO_RESTRICTION_FOUND", "확인 범위 내 제한 미발견"],
  B: ["APPROVAL_REQUIRED", "사전 승인·서류 필요"],
  C: ["PROHIBITED", "반입 금지"],
  D: ["UNKNOWN", "판단 보류"],
} as const;

export const fakeMedications = (["A", "B", "C", "D"] as const).map(
  (letter, index) => ({
    medicationId: `00000000-0000-4000-8000-00000000010${index}`,
    productName: `예시 의약품 ${letter} ${["500mg", "200mg", "20mg", "10mg"][index]}`,
    manufacturer: null,
    dosageForm: "정제",
    category: null,
    imageUrl: null,
    strengths: [
      {
        whoInn: `ingredient-${letter.toLowerCase()}`,
        amount: "10",
        amountUnit: "mg",
        basisQuantity: "1",
        basisUnit: "tablet",
      },
    ],
    outcome: outcomes[letter],
  })
);

function medicationEntry(medicationId: string) {
  return fakeMedications.find((entry) => entry.medicationId === medicationId);
}

const fakeRule = {
  id: "fake-rule",
  type: "unconditional",
  parameters: {},
  targetType: "ALL",
  targetMedicationClass: null,
  targetIngredientIds: [],
  evidence: [
    {
      url: "https://example.gov/rule",
      locator: "제1조",
      authority: "예시 기관",
      quote: "예시 인용문",
    },
  ],
  nextAction: null,
};

function assessedMedication(medicationId: string) {
  const entry = medicationEntry(medicationId)!;
  const [status, displayLabel] = entry.outcome;
  return {
    medicationId,
    productName: entry.productName,
    medicationDataVersion: "2026.12.04",
    imageUrl: null,
    status,
    displayLabel,
    reason: `${entry.productName} 판정 사유`,
    rules: status === "APPROVAL_REQUIRED" ? [fakeRule] : [],
    nextAction: `${entry.productName} 다음 행동`,
  };
}

type Stored = { historyId: string; destination: string; at: string };

export function installFakeApi({ histories = 6 } = {}) {
  const stored: Stored[] = Array.from({ length: histories }, (_, index) => ({
    historyId: `00000000-0000-4000-8000-0000000002${String(index).padStart(2, "0")}`,
    destination: ["JP", "US", "TH", "JP", "VN", "GB"][index % 6],
    at: new Date(Date.UTC(2026, 11 - index, 8, 10)).toISOString(),
  }));
  const state = { assessFails: false, photoFails: false };
  const items = (): AssessmentRequestItem[] =>
    fakeMedications.slice(0, 2).map(({ medicationId }) => ({ medicationId }));

  const account = {
    id: crypto.randomUUID(),
    email: "traveler@yakgwa.kr",
    name: "김여행",
  };
  onApi("POST /api/auth/login", ({ body }) =>
    (body as { password: string }).password === "demo-pass-1"
      ? jsonResponse(account)
      : jsonResponse({ code: "INVALID_CREDENTIALS" }, 401)
  );
  onApi("POST /api/auth/signup", ({ body }) =>
    (body as { email: string }).email === account.email
      ? jsonResponse({ code: "EMAIL_TAKEN" }, 409)
      : jsonResponse({ ...account, name: (body as { name: string }).name })
  );
  onApi("PATCH /api/auth/me", ({ body }) => {
    const patch = body as {
      name?: string;
      profileMascot?: string;
      noticeAcknowledged?: boolean;
    };
    if (patch.name !== undefined) account.name = patch.name;
    if (patch.profileMascot !== undefined)
      Object.assign(account, { profileMascot: patch.profileMascot });
    if (patch.noticeAcknowledged !== undefined)
      Object.assign(account, { noticeAcknowledged: patch.noticeAcknowledged });
    return jsonResponse(account);
  });
  onApi("POST /api/auth/logout", () => new Response(null, { status: 204 }));
  onApi("GET /api/countries", () => jsonResponse(countries));
  onApi("GET /api/sources", () =>
    jsonResponse({
      sources: [
        {
          id: "mhlw-personal-import",
          authority: "일본 후생노동성",
          url: "https://www.mhlw.go.jp/english/policy/health-medical/pharmaceuticals/01.html",
          checkedOn: "2026-12-04",
        },
      ],
      policy: {
        policyVersion: "policy-2026-12-04",
        reviewedOn: "2026-12-04",
        medicationDataVersion: "mfds-2026-12-04",
        disclaimer:
          "이 결과는 공개된 공식 규정을 바탕으로 한 안내이며 최종 반입 여부는 입국 세관과 관계 기관의 판단에 따릅니다.",
        coverage: {
          areas: [
            { area: "CUSTOMS", status: "REVIEWED", limitation: null },
            { area: "PHARMACEUTICAL", status: "REVIEWED", limitation: null },
            {
              area: "CONTROLLED_SUBSTANCE",
              status: "REVIEWED",
              limitation: null,
            },
          ],
        },
        scope: {
          included: ["본인이 쓸 약", "본인이 직접 휴대", "일본 입국 시점"],
          excluded:
            "국제우편 발송·대리 운반·판매·양도·주사제는 다루지 않습니다.",
        },
      },
    })
  );
  onApi("POST /api/medications/photo-search", () => {
    const { outcome: _outcome, ...medication } = fakeMedications[1];
    return state.photoFails
      ? jsonResponse({ code: "PHOTO_UNREADABLE" }, 422)
      : jsonResponse({
          reading: { isMedication: true, productName: medication.productName },
          candidates: [{ score: 0.9, medication }],
        });
  });
  onApi("GET /api/medications", ({ url }) => {
    const query = url.searchParams.get("q") ?? "";
    return jsonResponse({
      medications: fakeMedications
        .filter(({ productName }) => productName.includes(query))
        .map(({ outcome: _outcome, ...medication }) => medication),
    });
  });
  onApi("GET /api/medications/:medicationId", ({ params }) => {
    const entry = medicationEntry(params.medicationId);
    if (!entry) return jsonResponse({ code: "NOT_FOUND" }, 404);
    const { outcome: _outcome, ...medication } = entry;
    return jsonResponse(medication);
  });
  onApi("POST /api/assessments", ({ body }) => {
    if (state.assessFails) return jsonResponse({ code: "INTERNAL" }, 500);
    const request = body as {
      destination: string;
      medications: AssessmentRequestItem[];
    };
    const historyId = crypto.randomUUID();
    stored.unshift({
      historyId,
      destination: request.destination,
      at: new Date().toISOString(),
    });
    return jsonResponse(
      assessmentResult({
        historyId,
        destination: request.destination,
        medications: request.medications.map(({ medicationId }) =>
          assessedMedication(medicationId)
        ),
      })
    );
  });
  onApi("GET /api/assessments/history", () =>
    jsonResponse({
      histories: stored.map(({ historyId, destination, at }) =>
        historySummary(historyId, {
          destination,
          assessedAt: at,
          medicationCount: 2,
          items: items().map(({ medicationId }) => {
            const { productName, status, displayLabel } =
              assessedMedication(medicationId);
            return { medicationId, productName, status, displayLabel };
          }),
        })
      ),
      nextCursor: null,
    })
  );
  onApi("GET /api/assessments/history/:historyId", ({ params }) => {
    const found = stored.find(
      ({ historyId }) => historyId === params.historyId
    );
    if (!found) return jsonResponse({ code: "NOT_FOUND" }, 404);
    return jsonResponse(
      historyDetail(found.historyId, items(), {
        destination: found.destination,
        assessedAt: found.at,
        medications: items().map(({ medicationId }) =>
          assessedMedication(medicationId)
        ),
      })
    );
  });
  onApi("DELETE /api/assessments/history/:historyId", ({ params }) => {
    const index = stored.findIndex(
      ({ historyId }) => historyId === params.historyId
    );
    if (index >= 0) stored.splice(index, 1);
    return new Response(null, { status: 204 });
  });
  return state;
}
