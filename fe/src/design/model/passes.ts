import type {
  AssessmentResponse,
  DisplayedAssessment,
} from "../../features/assessment/types";
import type { Evidence } from "../../features/assessment/types";
import type { HistoryDetail } from "../../features/history/historyDetail";
import type { HistorySummary } from "../../features/history/useHistoryList";
import { medicationLabelOf, medicationOf } from "./catalog";
import type { DemoMedication, DemoPass, DemoTrip } from "./types";

type Assessed = Pick<DisplayedAssessment, "medications">;

/** 규칙마다 같은 출처가 겹쳐 나오므로 url·조문·인용문이 같은 근거는 한 번만 둔다. */
function evidenceOf(
  rules: Assessed["medications"][number]["rules"]
): Evidence[] {
  const unique = new Map(
    rules
      .flatMap(({ evidence }) => evidence)
      .map((source) => [
        JSON.stringify([source.url, source.locator, source.quote]),
        source,
      ])
  );
  return [...unique.values()];
}

function medicationsOf(assessment: Assessed, trip: DemoTrip): DemoMedication[] {
  return assessment.medications.map((medication) => {
    const label = medicationLabelOf(medication.medicationId);
    const item = trip.items.find(
      ({ medicationId }) => medicationId === medication.medicationId
    );
    return {
      id: medication.medicationId,
      name: medication.productName,
      ingredient: label?.ingredient ?? "",
      unit: item?.unit ?? label?.unit ?? "",
      status: medication.status,
      displayLabel: medication.displayLabel,
      reason: medication.reason,
      nextAction: medication.nextAction,
      evidence: evidenceOf(medication.rules),
      rules: medication.rules,
      requiredProcedures: medication.requiredProcedures,
      imageUrl:
        medication.imageUrl ??
        medicationOf(medication.medicationId)?.imageUrl ??
        null,
    };
  });
}

function metadataOf(assessment: DisplayedAssessment) {
  const {
    policyVersion,
    policyCommitSha,
    medicationDataVersion,
    reviewedOn,
    referenceSources,
    disclaimer,
    scope,
    coverage,
  } = assessment;
  return {
    policyVersion,
    policyCommitSha,
    medicationDataVersion,
    reviewedOn,
    referenceSources,
    disclaimer,
    scope,
    coverage,
  };
}

/** 방금 받은 판정 응답으로 결과 화면의 판정 한 건을 만든다. */
export function passFromAssessment(
  response: AssessmentResponse,
  trip: DemoTrip
): DemoPass {
  return {
    id: response.historyId ?? crypto.randomUUID(),
    trip: structuredClone(trip),
    createdAt: response.assessedAt ?? new Date().toISOString(),
    medications: medicationsOf(response, trip),
    metadata: metadataOf(response),
    questions: response.questions,
    sessionId: response.sessionId,
  };
}

/** 조회 기록 상세(당시 판정 스냅샷과 입력)로 결과 화면의 판정 한 건을 만든다. */
export function passFromHistoryDetail(
  historyId: string,
  detail: HistoryDetail
): DemoPass {
  const trip: DemoTrip = {
    mode: detail.input.trip ? "detailed" : "simple",
    origin: detail.origin ?? "",
    destination: detail.destination ?? "",
    purpose: detail.input.trip?.purpose ?? "",
    stayDays: detail.input.trip?.stayDays ?? 0,
    startDate: detail.input.trip?.startDate ?? "",
    items: detail.input.medications.map(({ medicationId, quantity, unit }) => ({
      medicationId,
      quantity: quantity === undefined ? "" : String(quantity),
      ...(unit && { unit }),
    })),
  };
  return {
    id: historyId,
    trip,
    createdAt: detail.assessedAt ?? new Date().toISOString(),
    medications: medicationsOf(detail, trip),
    metadata: metadataOf(detail),
  };
}

/** 조회 기록 목록의 카드 한 장. 사유·다음 행동은 상세를 열 때 채운다. */
export function passFromHistorySummary(summary: HistorySummary): DemoPass {
  return {
    id: summary.historyId,
    createdAt: summary.assessedAt,
    trip: {
      mode: "simple",
      origin: summary.origin,
      destination: summary.destination,
      purpose: "",
      stayDays: 0,
      startDate: "",
      items: summary.items.map(({ medicationId }) => ({
        medicationId,
        quantity: "",
      })),
    },
    medications: summary.items.map((item) => ({
      id: item.medicationId,
      name: item.productName,
      ingredient: "",
      unit: "",
      status: item.status,
      displayLabel: item.displayLabel,
      reason: "",
      nextAction: "",
      evidence: [],
    })),
  };
}
