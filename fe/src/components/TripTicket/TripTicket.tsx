import Icon from "../Icon/Icon";
import CountrySelect from "./CountrySelect";
import { countryName } from "../../features/countries/useCountries";
import type { Countries, Country } from "../../features/countries/useCountries";
import type { HistorySummary } from "../../features/history/useHistoryList";

const ticketBarClassName =
  "flex h-10 items-center gap-[0.6rem] px-5 text-white";

type TripTicketProps = {
  countries: Countries;
  destination: string | null;
  recentSearches: HistorySummary[];
  /** 최근 검색 기록의 약 정보를 불러오는 중인지 */
  restoring: boolean;
  onDestinationChange: (value: string) => void;
  onRestore: (history: HistorySummary) => void;
};

// 출발 국가는 한국으로 고정되어 선택하지 않고 표시만 한다.
function FixedCountry({
  caption,
  country,
}: {
  caption: string;
  country: Country;
}) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-[0.35rem]">
      <span className="text-xs/[14px] font-medium tracking-[0.2px]">
        {caption}
      </span>
      <span className="inline-flex max-w-full items-center px-1 py-[0.15rem] font-ticket text-[28px]/[28px] font-bold tracking-[1.4px] text-teal tablet:text-2xl/6 compact:px-0 compact:text-lg/[18px] compact:tracking-normal">
        <span className="truncate">{country.name}</span>
      </span>
      <span className="mt-[0.2rem] text-base/normal font-semibold text-secondary">
        {country.code3}
      </span>
    </div>
  );
}

function CountryPlaceholder({
  countries,
}: {
  countries: Exclude<Countries, { status: "success" }>;
}) {
  if (countries.status === "loading") {
    return (
      <p className="m-0 text-center text-sm/normal text-muted" role="status">
        지원 국가를 불러오는 중이에요.
      </p>
    );
  }
  return (
    <div className="flex flex-col items-center gap-2 text-center" role="alert">
      <p className="m-0 text-sm/normal text-danger">
        지원 국가를 불러오지 못했어요.
      </p>
      <button
        type="button"
        className="rounded-full border border-solid border-border bg-white px-3 py-1.5 text-xs/4 font-semibold text-teal hover:bg-mint"
        onClick={countries.retry}
      >
        다시 시도
      </button>
    </div>
  );
}

function TripTicket({
  countries,
  destination,
  recentSearches,
  restoring,
  onDestinationChange,
  onRestore,
}: TripTicketProps) {
  return (
    <section
      className="grid grid-cols-[minmax(0,1fr)_208px] text-teal tablet:grid-cols-1"
      aria-label="여행 국가와 최근 검색"
    >
      <div className="min-w-0 overflow-hidden rounded-[23px] rounded-r-[14px] border border-r-0 border-solid border-border tablet:rounded-t-[20px] tablet:rounded-b-none tablet:border-r tablet:border-b-0">
        <div className={`${ticketBarClassName} bg-ticket`}>
          <Icon name="takeoff" size={18} />
          <span className="font-ticket text-xs/4 font-bold tracking-[1.2px]">
            BOARDING PASS
          </span>
        </div>
        <div className="grid min-h-[163px] grid-cols-[minmax(0,1fr)_138px_minmax(0,1fr)] items-center px-5 py-6 tablet:min-h-[150px] tablet:grid-cols-[minmax(0,1fr)_80px_minmax(0,1fr)] tablet:px-3 compact:grid-cols-[minmax(0,1fr)_40px_minmax(0,1fr)] compact:px-2">
          {countries.status === "success" ? (
            <FixedCountry caption="FROM :" country={countries.origin} />
          ) : (
            <CountryPlaceholder countries={countries} />
          )}
          <div
            className="flex items-center gap-2 compact:gap-0"
            aria-hidden="true"
          >
            <span className="h-0.5 flex-1 bg-[#dedede] compact:hidden" />
            <i className="grid size-10 shrink-0 place-items-center rounded-full bg-mint">
              <Icon name="plane" size={22} />
            </i>
            <span className="h-0.5 flex-1 bg-[#dedede] compact:hidden" />
          </div>
          {countries.status === "success" && destination ? (
            <CountrySelect
              label="도착 국가"
              caption="TO :"
              value={destination}
              options={countries.destinations}
              onChange={onDestinationChange}
            />
          ) : (
            <span aria-hidden="true" />
          )}
        </div>
      </div>
      <aside
        className="min-w-0 overflow-hidden rounded-[23px] rounded-l-[14px] border border-solid border-border [border-left-style:dashed] tablet:rounded-t-none tablet:rounded-b-[20px] tablet:border-solid tablet:[border-top-style:dashed]"
        aria-label="최근 검색 기록"
      >
        <div
          className={`${ticketBarClassName} justify-between bg-history tablet:h-8 tablet:bg-mint tablet:bg-none tablet:text-teal`}
        >
          <span className="font-body text-xs/[14px] font-bold tracking-[0.2px]">
            최근 검색 기록
          </span>
          <Icon name="history" size={15} />
        </div>
        {restoring && (
          <p
            className="m-0 px-5 pt-3 text-center text-xs/normal text-muted tablet:px-3"
            role="status"
          >
            최근 검색 기록을 불러오는 중이에요.
          </p>
        )}
        {recentSearches.length > 0 ? (
          <ul className="m-0 grid list-none gap-2 p-5 tablet:grid-cols-3 tablet:gap-1.5 tablet:p-3 compact:grid-cols-1">
            {recentSearches.map((search, index) => (
              <li key={search.historyId}>
                <button
                  className="flex min-h-[34px] w-full items-center justify-between rounded-full border border-solid border-border bg-white px-3.5 py-[0.35rem] text-left text-xs/4 font-semibold tracking-[0.1px] text-secondary hover:border-teal hover:bg-mint tablet:gap-1 tablet:px-2 tablet:py-[0.4rem]"
                  type="button"
                  onClick={() => onRestore(search)}
                  aria-label={`최근 검색 ${index + 1}: ${countryName(countries, search.destination)}, 약 ${search.medicationCount}개 불러오기`}
                >
                  <span>
                    {countryName(countries, search.destination)} · 약{" "}
                    {search.medicationCount}개
                  </span>
                  <Icon name="restore" size={15} className="text-teal" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p
            className="m-0 px-5 py-6 text-center text-xs/normal text-muted tablet:px-3 tablet:py-4"
            role="status"
          >
            최근 검색 기록이 없어요.
          </p>
        )}
      </aside>
    </section>
  );
}

export default TripTicket;
