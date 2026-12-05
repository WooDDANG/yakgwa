import { useState } from "react";
import { sampleMedications } from "./sampleData";
import {
  addRecentSearch,
  loadRecentSearches,
  saveRecentSearches,
} from "./recentSearchStorage";
import type { CountryCode, SearchSnapshot } from "./types";

export function useMedicationSearch() {
  const [departure, setDeparture] = useState<CountryCode>("KR");
  const [destination, setDestination] = useState<CountryCode>("JP");
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState(
    sampleMedications.map(({ id }) => id)
  );
  const [recentSearches, setRecentSearches] = useState(loadRecentSearches);
  const [error, setError] = useState("");

  const selectedMedications = selectedIds.flatMap((id) =>
    sampleMedications.filter((medication) => medication.id === id)
  );

  function addMedication(id: string) {
    setSelectedIds((previous) =>
      previous.includes(id) ? previous : [...previous, id]
    );
    setQuery("");
    setError("");
  }

  function removeMedication(id: string) {
    setSelectedIds((previous) =>
      previous.filter((selectedId) => selectedId !== id)
    );
  }

  function restoreSearch(search: SearchSnapshot) {
    setDeparture(search.departure);
    setDestination(search.destination);
    setSelectedIds([...search.medicationIds]);
    setQuery("");
    setError("");
  }

  function reset() {
    setDeparture("KR");
    setDestination("JP");
    setSelectedIds([]);
    setQuery("");
    setError("");
  }

  function prepareLookup() {
    if (selectedIds.length === 0) {
      setError("조회할 약을 한 개 이상 추가해 주세요.");
      return false;
    }
    if (departure === destination) {
      setError("출발 국가와 도착 국가를 다르게 선택해 주세요.");
      return false;
    }
    const nextRecentSearches = addRecentSearch(recentSearches, {
      departure,
      destination,
      medicationIds: selectedIds,
    });
    saveRecentSearches(nextRecentSearches);
    setRecentSearches(nextRecentSearches);
    setError("");
    return true;
  }

  return {
    departure,
    destination,
    query,
    selectedMedications,
    recentSearches,
    error,
    setDeparture,
    setDestination,
    setQuery,
    addMedication,
    removeMedication,
    restoreSearch,
    reset,
    prepareLookup,
  };
}
