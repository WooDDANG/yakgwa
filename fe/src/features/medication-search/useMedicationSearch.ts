import { useState } from "react";
import type {
  AssessmentRequest,
  AssessmentRequestItem,
} from "../assessment/types";
import { fetchMedication } from "./api";
import { medicationUnits } from "./format";
import type { Medication } from "./types";

/** 약별 소지 수량 입력. quantity가 빈 문자열이면 수량 없이 판정한다. */
export type QuantityInput = { quantity: string; unit: string };

/** defaultDestination: 지원 국가 목록의 첫 목적지. 불러오기 전에는 null이다. */
export function useMedicationSearch(defaultDestination: string | null) {
  const [selectedDestination, setDestination] = useState<string | null>(null);
  const destination = selectedDestination ?? defaultDestination;
  const [query, setQuery] = useState("");
  const [selectedMedications, setSelectedMedications] = useState<Medication[]>(
    []
  );
  const [quantities, setQuantities] = useState<Record<string, QuantityInput>>(
    {}
  );
  const [error, setError] = useState("");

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
  }

  function removeMedication(medicationId: string) {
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
  }

  /**
   * 조회 기록의 목적지·약 목록·수량을 다시 채운다.
   * 기록에는 품목 ID만 있어 품목 정보는 약 상세 API로 다시 가져온다.
   */
  async function restoreSearch(pending: Promise<AssessmentRequest>) {
    let search: AssessmentRequest;
    let medications: Medication[];
    try {
      search = await pending;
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
    setDestination(search.destination);
    setSelectedMedications(medications);
    setQuantities(
      Object.fromEntries(
        search.medications.flatMap(({ medicationId, quantity, unit }) =>
          quantity !== undefined && unit
            ? [[medicationId, { quantity: String(quantity), unit }]]
            : []
        )
      )
    );
    setQuery("");
    setError("");
  }

  function reset() {
    setDestination(null);
    setSelectedMedications([]);
    setQuantities({});
    setQuery("");
    setError("");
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
    setDestination,
    setQuery,
    addMedication,
    removeMedication,
    changeQuantity,
    restoreSearch,
    reset,
    prepareLookup,
  };
}
