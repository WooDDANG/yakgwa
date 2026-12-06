import { useState } from "react";
import {
  addRecentSearch,
  loadRecentSearches,
  saveRecentSearches,
} from "./recentSearchStorage";
import type { AssessmentRequestItem } from "../assessment/types";
import { medicationUnits } from "./format";
import type { Medication, SearchSnapshot } from "./types";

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
  const [recentSearches, setRecentSearches] = useState(loadRecentSearches);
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

  function restoreSearch(search: SearchSnapshot) {
    setDestination(search.destination);
    setSelectedMedications([...search.medications]);
    setQuantities({});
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
    const nextRecentSearches = addRecentSearch(recentSearches, {
      destination,
      medications: selectedMedications,
    });
    saveRecentSearches(nextRecentSearches);
    setRecentSearches(nextRecentSearches);
    setError("");
    return items;
  }

  return {
    destination,
    query,
    selectedMedications,
    quantityOf,
    recentSearches,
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
