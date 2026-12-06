import { useState } from "react";
import { classifyApiFailure } from "../../api/client";
import type {
  AssessmentRequest,
  AssessmentRequestItem,
} from "../assessment/types";
import { fetchMedication } from "./api";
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

  function changeDestination(code: string) {
    setSelectedDestination(code);
    onInputChange();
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
    onInputChange();
  }

  function removeMedication(medicationId: string) {
    onInputChange();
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
    onInputChange();
  }

  /**
   * 조회 기록의 목적지·약 목록·수량을 다시 채운다.
   * 기록에는 품목 ID만 있어 품목 정보는 약 상세 API로 다시 가져온다.
   */
  async function restoreSearch(pending: Promise<AssessmentRequest>) {
    let search: AssessmentRequest;
    try {
      search = await pending;
    } catch (error) {
      setError(
        classifyApiFailure(error) === "not-found"
          ? "최근 검색 기록을 불러오지 못했어요. 이미 삭제되었을 수 있어요."
          : "최근 검색 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요."
      );
      return;
    }
    let medications: Medication[];
    try {
      medications = await Promise.all(
        search.medications.map(({ medicationId }) =>
          fetchMedication(medicationId)
        )
      );
    } catch {
      setError(
        "최근 검색 기록의 약 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요."
      );
      return;
    }
    setSelectedDestination(search.destination);
    setSelectedMedications(medications);
    // 단위 없이 수량만 보낸 기록은 수량 입력의 기본 단위로 채운다.
    setQuantities(
      Object.fromEntries(
        search.medications.flatMap(({ quantity, unit }, index) =>
          quantity === undefined
            ? []
            : [
                [
                  medications[index].medicationId,
                  {
                    quantity: String(quantity),
                    unit: unit ?? medicationUnits(medications[index])[0] ?? "",
                  },
                ],
              ]
        )
      )
    );
    setQuery("");
    setError("");
    onInputChange();
  }

  function reset() {
    setSelectedDestination(null);
    setSelectedMedications([]);
    setQuantities({});
    setQuery("");
    setError("");
    onInputChange();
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
      if (!/^[1-9]\d*$/.test(quantity.trim()) || !unit) {
        setError("수량은 1 이상의 정수로 입력하거나 비워 두세요.");
        return null;
      }
      items.push({ medicationId, quantity: Number(quantity.trim()), unit });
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
