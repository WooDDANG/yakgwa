import { useState } from "react";
import {
  addRecentSearch,
  loadRecentSearches,
  saveRecentSearches,
} from "./recentSearchStorage";
import type { Medication, SearchSnapshot } from "./types";

/** defaultDestination: 지원 국가 목록의 첫 목적지. 불러오기 전에는 null이다. */
export function useMedicationSearch(defaultDestination: string | null) {
  const [selectedDestination, setDestination] = useState<string | null>(null);
  const destination = selectedDestination ?? defaultDestination;
  const [query, setQuery] = useState("");
  const [selectedMedications, setSelectedMedications] = useState<Medication[]>(
    []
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
  }

  function restoreSearch(search: SearchSnapshot) {
    setDestination(search.destination);
    setSelectedMedications([...search.medications]);
    setQuery("");
    setError("");
  }

  function reset() {
    setDestination(null);
    setSelectedMedications([]);
    setQuery("");
    setError("");
  }

  function prepareLookup() {
    if (selectedMedications.length === 0) {
      setError("조회할 약을 한 개 이상 추가해 주세요.");
      return false;
    }
    if (!destination) {
      setError("도착 국가를 선택해 주세요.");
      return false;
    }
    const nextRecentSearches = addRecentSearch(recentSearches, {
      destination,
      medications: selectedMedications,
    });
    saveRecentSearches(nextRecentSearches);
    setRecentSearches(nextRecentSearches);
    setError("");
    return true;
  }

  return {
    destination,
    query,
    selectedMedications,
    recentSearches,
    error,
    setDestination,
    setQuery,
    addMedication,
    removeMedication,
    restoreSearch,
    reset,
    prepareLookup,
  };
}
