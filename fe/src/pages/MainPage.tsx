import { useState } from "react";
import Icon from "../components/Icon/Icon";
import MedicationDetailsModal from "../components/MedicationDetailsModal/MedicationDetailsModal";
import MedicationList from "../components/MedicationList/MedicationList";
import MedicationSearch from "../components/MedicationSearch/MedicationSearch";
import TravelTip from "../components/TravelTip/TravelTip";
import TripTicket from "../components/TripTicket/TripTicket";
import { useCountries } from "../features/countries/useCountries";
import { useMedicationSearch } from "../features/medication-search/useMedicationSearch";
import type { Medication } from "../features/medication-search/types";
import { showComingSoon } from "../utils/showComingSoon";

const actionButtonClassName =
  "flex min-h-[50px] items-center justify-center gap-3 rounded-full border border-solid px-4 py-[0.6rem] text-base/5 font-semibold disabled:cursor-not-allowed disabled:opacity-50";

function MainPage() {
  const countries = useCountries();
  const search = useMedicationSearch(
    countries.status === "success"
      ? (countries.destinations[0]?.code ?? null)
      : null
  );
  const [details, setDetails] = useState<Medication | null>(null);
  const visibleRecentSearches = search.recentSearches.slice(0, 3);

  return (
    <div>
      <header className="mb-[50px] tablet:mb-7">
        <div className="flex items-center justify-between gap-4 tablet:flex-wrap tablet:items-start tablet:gap-2">
          <h1 className="m-0 text-[40px]/[36px] font-bold tracking-[-0.25px] tablet:text-[clamp(1.5rem,5vw,2rem)] tablet:leading-[1.3]">
            출입국 의약품 반입 조회
          </h1>
        </div>
        <p className="mt-2.5 mr-0 mb-0 ml-[5px] text-sm/[21px] break-keep text-muted tablet:ml-0">
          도착 국가와 소지할 약을 선택하고, 여행에 필요한 의약품 정보를
          확인하세요.
        </p>
      </header>
      <div className="flex min-h-[890px] flex-col gap-[34px] rounded-[25px] border border-solid border-border bg-white p-8 shadow-card tablet:min-h-[780px] tablet:gap-7 tablet:p-5 compact:p-4">
        <TripTicket
          countries={countries}
          destination={search.destination}
          recentSearches={visibleRecentSearches}
          onDestinationChange={search.setDestination}
          onRestore={search.restoreSearch}
        />
        <MedicationSearch
          query={search.query}
          selectedIds={search.selectedMedications.map(
            ({ medicationId }) => medicationId
          )}
          onQueryChange={search.setQuery}
          onAdd={search.addMedication}
          onCamera={showComingSoon}
        />
        <MedicationList
          medications={search.selectedMedications}
          onRemove={search.removeMedication}
          onDetails={setDetails}
        />
        <div className="mt-7">
          {search.error && (
            <p className="m-0 mb-4 text-sm/normal text-danger" role="alert">
              {search.error}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 compact:gap-2">
            <button
              type="button"
              className={`${actionButtonClassName} border-border bg-white text-teal hover:bg-mint`}
              onClick={search.reset}
            >
              <Icon name="reset" size={17} />
              초기화
            </button>
            <button
              type="button"
              disabled={countries.status !== "success"}
              className={`${actionButtonClassName} border-teal bg-teal text-white hover:bg-[color-mix(in_srgb,var(--color-teal)_90%,black)]`}
              onClick={() => {
                if (search.prepareLookup()) showComingSoon();
              }}
            >
              <Icon name="checklist" size={20} />
              조회
            </button>
          </div>
        </div>
      </div>
      <TravelTip />
      {details && (
        <MedicationDetailsModal
          medication={details}
          onClose={() => setDetails(null)}
        />
      )}
    </div>
  );
}

export default MainPage;
