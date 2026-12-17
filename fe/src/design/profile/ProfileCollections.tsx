import MedicationCabinet from "./MedicationCabinet";
import { favoriteRoutes } from "./profilePreview";

function FavoriteCountries() {
  return (
    <section
      className="min-w-0 rounded-2xl border border-solid border-pass-line p-4"
      aria-labelledby="favorite-countries-title"
    >
      <h3
        id="favorite-countries-title"
        className="mt-0 mb-2.5 flex items-center gap-2 text-xs font-bold"
      >
        <img
          src="/images/design/route-airplane.svg"
          alt=""
          className="h-[18px] w-7 object-cover [object-position:center]"
        />
        자주가는 국가
      </h3>
      <div className="grid grid-cols-2 gap-2.5">
        {favoriteRoutes.map((route) => (
          <div key={route.label} className="min-w-0">
            <div className="rounded-full bg-[#2d5085] text-center text-xs/[20px] font-bold text-white">
              {route.label}
            </div>
            <div className="mt-2.5 rounded-2xl border border-solid border-pass-line px-3 py-2.5">
              <div className="flex items-center justify-between gap-1 text-[10px]">
                <span className="font-pass-label font-semibold text-pass-alert">
                  {route.code}
                </span>
                <span className="text-pass-quiet">총 {route.count}회</span>
              </div>
              <p className="mt-1 mb-0 text-base font-bold">{route.country}</p>
            </div>
            <div className="mt-3.5 flex min-h-[26px] flex-wrap items-center gap-1.5">
              {route.others.map((country) => (
                <span
                  key={country.code}
                  className="rounded-full border border-solid border-pass-line px-1.5 py-1 text-[10px] font-medium whitespace-nowrap"
                >
                  <span className="font-pass-label font-bold text-pass-number">
                    {country.code}
                  </span>{" "}
                  {country.country}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function ProfileCollections() {
  return (
    <div className="mt-7 grid grid-cols-2 gap-5 mobile:grid-cols-1 mobile:gap-4">
      <p className="col-span-full m-0 text-xs text-pass-muted">
        자주 가는 국가와 복용약 보관함은 화면 확인용 예시입니다. 실제 계정에
        저장된 정보가 아닙니다.
      </p>
      <FavoriteCountries />
      <MedicationCabinet />
    </div>
  );
}
