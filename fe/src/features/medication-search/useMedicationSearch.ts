import { useState } from "react";
import {
  addRecentSearch,
  loadRecentSearches,
  saveRecentSearches,
} from "./recentSearchStorage";
import type { CountryCode, Medication, SearchSnapshot } from "./types";

export function useMedicationSearch() {
  const [departure, setDeparture] = useState<CountryCode>("KR");
  const [destination, setDestination] = useState<CountryCode>("JP");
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
    setDeparture(search.departure);
    setDestination(search.destination);
    setSelectedMedications([...search.medications]);
    setQuery("");
    setError("");
  }

  function reset() {
    setDeparture("KR");
    setDestination("JP");
    setSelectedMedications([]);
    setQuery("");
    setError("");
  }

  function prepareLookup() {
    if (selectedMedications.length === 0) {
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
      medications: selectedMedications,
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
