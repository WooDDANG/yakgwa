import HistoryNavigationButton from "../components/HistoryNavigationButton";
import TicketEdge from "./TicketEdge";
import { textButtonClassName } from "../components/controlStyles";
import { countryOf } from "../model/catalog";
import type { DemoMedication, DemoPass } from "../model/types";
import HistoryCounts from "./HistoryCounts";
import HistoryMedicationList from "./HistoryMedicationList";
import HistoryRoute from "./HistoryRoute";
import {
  historyStatusOf,
  sortHistoryMedications,
  type HistoryStatus,
} from "./historyStatus";
import type { RoutePillTone } from "../components/RoutePillRow";

const pillToneByStatus: Record<HistoryStatus, RoutePillTone> = {
  prohibited: "coral",
  caution: "blue",
  allowed: "gray",
};

type Props = {
  pass: DemoPass;
  index: number;
  onOpen: () => void;
  onDelete?: () => void;
  onSelectMedication?: (medication: DemoMedication) => void;
};

export default function HistoryCard({
  pass,
  index,
  onOpen,
  onDelete,
  onSelectMedication,
}: Props) {
  const destination = countryOf(pass.trip.destination);
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date(pass.createdAt))
    .replaceAll("-", ".");
  const medications = sortHistoryMedications(pass.medications);
  const pillTones = medications.map(
    (medication) => pillToneByStatus[historyStatusOf(medication)]
  );
  const blue = index % 2 === 1;

  return (
    <article
      aria-label={`${destination?.name ?? pass.trip.destination} ${date} 검색 기록`}
      className="history-ticket flex min-w-0 flex-col drop-shadow-pass-ticket"
    >
      <TicketEdge side="top" blue={blue}>
        <h2 className="m-0 text-base/6 font-bold tracking-[1px]">
          조회일 : <time dateTime={pass.createdAt}>{date}</time>
        </h2>
      </TicketEdge>
      <div className="history-journey bg-pass-panel px-5 pt-[23px] pb-[30px] [mask-image:radial-gradient(circle_at_0_100%,transparent_8px,#000_8.5px),radial-gradient(circle_at_100%_100%,transparent_8px,#000_8.5px)] [mask-composite:intersect]">
        <HistoryRoute
          trip={pass.trip}
          medicationCount={medications.length}
          pillTones={pillTones}
        />
        <div className="mt-4">
          <HistoryCounts medications={medications} />
        </div>
      </div>
      <div className="history-medications relative flex min-h-[241px] flex-1 flex-col bg-pass-panel px-5 pt-7 pb-6 [mask-image:radial-gradient(circle_at_0_0,transparent_8px,#000_8.5px),radial-gradient(circle_at_100%_0,transparent_8px,#000_8.5px)] [mask-composite:intersect]">
        <div
          aria-hidden="true"
          className="absolute inset-x-5 top-0 border-0 border-t-2 border-dashed border-pass-line"
        />

        <div className="mb-2.5 flex items-center justify-between gap-2 text-xs/5">
          <h3 className="m-0 text-xs/5 font-bold">검색한 의약품 목록</h3>
          <span className="text-pass-info">총 {medications.length}종</span>
        </div>
        <HistoryMedicationList
          medications={medications}
          onSelect={onSelectMedication}
        />
        <div className="mt-auto flex items-center justify-between gap-2 mobile:mt-3 mobile:mb-1">
          <button
            type="button"
            onClick={onDelete}
            aria-label={`${destination?.name ?? pass.trip.destination} ${date} 조회 기록 삭제`}
            data-action="조회 기록 삭제 열기"
            className={
              textButtonClassName +
              " min-h-11 rounded-md border-0 bg-transparent px-0 pt-4 pb-0 text-xs/5 font-semibold text-pass-quiet transition-colors hover:text-pass-alert hover:underline mobile:min-w-11 mobile:py-0 mobile:text-left"
            }
          >
            삭제
          </button>
          <HistoryNavigationButton
            onClick={onOpen}
            aria-label={`${destination?.name ?? pass.trip.destination} ${date} 조회 기록 결과 다시 보기`}
            data-action="조회 기록 결과 다시 보기"
            className="px-0 pt-4 pb-0 mobile:py-0"
          >
            결과 다시 보기 →
          </HistoryNavigationButton>
        </div>
      </div>
      <TicketEdge side="bottom" blue={blue} />
    </article>
  );
}
