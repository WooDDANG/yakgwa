import { useState } from "react";
import { loadRecentSearches } from "../features/medication-search/recentSearchStorage";
import { countryName, useCountries } from "../features/countries/useCountries";

function RecordsPage() {
  const [searchHistory] = useState(loadRecentSearches);
  const countries = useCountries();

  return (
    <>
      <h1>기록</h1>
      {searchHistory.length > 0 ? (
        <ol>
          {searchHistory.map((search) => (
            <li key={search.id}>
              <p>
                대한민국 → {countryName(countries, search.destination)} · 약{" "}
                {search.medications.length}개
                <br />
                {search.medications
                  .map(({ productName }) => productName)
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

export default RecordsPage;
