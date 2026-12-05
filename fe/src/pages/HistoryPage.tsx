import { useState } from "react";
import { loadRecentSearches } from "../features/medication-search/recentSearchStorage";
import {
  getCountry,
  sampleMedications,
} from "../features/medication-search/sampleData";

function HistoryPage() {
  const [searchHistory] = useState(loadRecentSearches);

  return (
    <>
      <h1>기록</h1>
      {searchHistory.length > 0 ? (
        <ol>
          {searchHistory.map((search) => (
            <li key={search.id}>
              <p>
                {getCountry(search.departure).name} →{" "}
                {getCountry(search.destination).name} · 약{" "}
                {search.medicationIds.length}개
                <br />
                {sampleMedications
                  .filter(({ id }) => search.medicationIds.includes(id))
                  .map(({ name }) => name)
                  .join(", ")}
              </p>
            </li>
          ))}
        </ol>
      ) : (
        <p>저장된 검색 기록이 없어요.</p>
      )}
    </>
  );
}

export default HistoryPage;
