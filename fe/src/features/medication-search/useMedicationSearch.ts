import { useRef, useState } from "react";
import { classifyApiFailure, getJson } from "../../api/client";
import type {
  AssessmentRequest,
  AssessmentRequestItem,
} from "../assessment/types";
import { medicationUnits } from "./format";
import type { Medication } from "./types";

/** 약별 소지 수량 입력. quantity가 빈 문자열이면 수량 없이 판정한다. */
export type QuantityInput = { quantity: string; unit: string };

/**
 * defaultDestination: 지원 국가 목록의 첫 목적지. 불러오기 전에는 null이다.
 * onInputChange: 목적지·약 목록·수량이 바뀌거나 초기화될 때 부른다(예: 이전 판정 오류 지우기).
 */
export function useMedicationSearch(
  defaultDestination: string | null,
  onInputChange: () => void
) {
  const [selectedDestination, setSelectedDestination] = useState<string | null>(
    null
  );
  const destination = selectedDestination ?? defaultDestination;
  const [query, setQuery] = useState("");
  const [selectedMedications, setSelectedMedications] = useState<Medication[]>(
    []
  );
  const [quantities, setQuantities] = useState<Record<string, QuantityInput>>(
    {}
  );
  const [error, setError] = useState("");
  const [restoring, setRestoring] = useState(false);
  // 늦게 끝난 이전 불러오기가 최신 불러오기 결과를 덮어쓰지 않도록 차수를 센다.
  const restoreGeneration = useRef(0);

  /** 여행자가 입력을 직접 바꿨다. 진행 중인 불러오기 결과는 더 이상 반영하지 않는다. */
  function inputChanged() {
    restoreGeneration.current += 1;
    setRestoring(false);
    onInputChange();
  }

  function changeDestination(code: string) {
    setSelectedDestination(code);
    inputChanged();
  }

  function addMedication(medication: Medication) {
    setSelectedMedications((previous) =>
      previous.some(
        ({ medicationId }) => medicationId === medication.medicationId
      )
        ? previous
        : [...previous, medication]
    );
    setQuery("");
    setError("");
    inputChanged();
  }

  function removeMedication(medicationId: string) {
    inputChanged();
    setSelectedMedications((previous) =>
      previous.filter((medication) => medication.medicationId !== medicationId)
    );
    setQuantities(({ [medicationId]: _removed, ...rest }) => rest);
  }

  function quantityOf(medication: Medication): QuantityInput {
    return (
      quantities[medication.medicationId] ?? {
        quantity: "",
        unit: medicationUnits(medication)[0] ?? "",
      }
    );
  }

  function changeQuantity(
    medication: Medication,
    change: Partial<QuantityInput>
  ) {
    setQuantities((previous) => ({
      ...previous,
      [medication.medicationId]: { ...quantityOf(medication), ...change },
    }));
    setError("");
    inputChanged();
  }

  /**
   * 조회 기록의 목적지·약 목록·수량을 다시 채운다. pending은 그 기록의 당시 요청 입력이다.
   * 기록에는 품목 ID만 있어 품목 정보는 약 상세 API로 다시 가져온다.
   * 찾을 수 없는(404) 품목은 빼고 채우며, 그 밖의 실패가 있거나 하나도 못 가져오면 입력을 그대로 둔다.
   */
  async function restoreSearch(pending: Promise<AssessmentRequest>) {
    const current = ++restoreGeneration.current;
    const stale = () => current !== restoreGeneration.current;
    setRestoring(true);

    let search: AssessmentRequest;
    try {
      search = await pending;
    } catch (error) {
      if (stale()) return;
      setRestoring(false);
      setError(
        classifyApiFailure(error) === "not-found"
          ? "최근 검색 기록을 불러오지 못했어요. 이미 삭제되었을 수 있어요."
          : "최근 검색 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요."
      );
      return;
    }
    if (stale()) return;

    const results = await Promise.allSettled(
      search.medications.map(({ medicationId }) =>
        getJson<Medication>(`/medications/${encodeURIComponent(medicationId)}`)
      )
    );
    if (stale()) return;
    setRestoring(false);

    // 품목 정보와 당시 요청 품목(수량·단위)을 짝지어 둔다.
    const restored: { medication: Medication; item: AssessmentRequestItem }[] =
      [];
    let missing = 0;
    for (const [index, result] of results.entries()) {
      if (result.status === "fulfilled") {
        restored.push({
          medication: result.value,
          item: search.medications[index],
        });
      } else if (classifyApiFailure(result.reason) === "not-found") {
        missing += 1;
      } else {
        return restoreFailed();
      }
    }
    if (restored.length === 0) return restoreFailed();

    setSelectedDestination(search.destination);
    setSelectedMedications(restored.map(({ medication }) => medication));
    // 단위 없이 수량만 보낸 기록은 수량 입력의 기본 단위로 채운다.
    setQuantities(
      Object.fromEntries(
        restored.flatMap(({ medication, item: { quantity, unit } }) =>
          quantity === undefined
            ? []
            : [
                [
                  medication.medicationId,
                  {
                    quantity: String(quantity),
                    unit: unit ?? medicationUnits(medication)[0] ?? "",
                  },
                ],
              ]
        )
      )
    );
    setQuery("");
    setError(
      missing > 0
        ? `최근 검색 기록의 약 중 ${missing}개를 찾을 수 없어 나머지만 불러왔어요.`
        : ""
    );
    // 불러오기 결과를 반영한 것이므로 차수를 올리는 inputChanged 대신 알리기만 한다.
    onInputChange();
  }

  function restoreFailed() {
    setError(
      "최근 검색 기록의 약 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요."
    );
  }

  function reset() {
    setSelectedDestination(null);
    setSelectedMedications([]);
    setQuantities({});
    setQuery("");
    setError("");
    inputChanged();
  }

  /** 조회 조건을 확인해 판정 요청 품목을 만든다. 조건이 맞지 않으면 안내하고 null을 돌려준다. */
  function prepareLookup(): AssessmentRequestItem[] | null {
    if (selectedMedications.length === 0) {
      setError("조회할 약을 한 개 이상 추가해 주세요.");
      return null;
    }
    if (!destination) {
      setError("도착 국가를 선택해 주세요.");
      return null;
    }
    const items: AssessmentRequestItem[] = [];
    for (const medication of selectedMedications) {
      const { quantity, unit } = quantityOf(medication);
      const { medicationId } = medication;
      if (quantity.trim() === "") {
        items.push({ medicationId });
        continue;
      }
      // 판정 요청 수량 계약: 1 이상 Number.MAX_SAFE_INTEGER 이하의 정수
      const count = Number(quantity.trim());
      if (
        !/^[1-9]\d*$/.test(quantity.trim()) ||
        !Number.isSafeInteger(count) ||
        !unit
      ) {
        setError(
          `수량은 1 이상 ${Number.MAX_SAFE_INTEGER.toLocaleString("en-US")} 이하의 정수로 입력하거나 비워 두세요.`
        );
        return null;
      }
      items.push({ medicationId, quantity: count, unit });
    }
    setError("");
    return items;
  }

  return {
    destination,
    query,
    selectedMedications,
    quantityOf,
    error,
    restoring,
    setDestination: changeDestination,
    setQuery,
    addMedication,
    removeMedication,
    changeQuantity,
    restoreSearch,
    reset,
    prepareLookup,
  };
}
