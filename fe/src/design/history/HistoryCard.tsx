import TicketEdge from "./TicketEdge";
import { textButtonClassName } from "../components/controlStyles";
import { countryOf, medicationOf } from "../model/fixtures";
import type { DemoPass } from "../model/types";
import HistoryCounts from "./HistoryCounts";
import { historyStatusOf, historyStatuses } from "./historyStatus";
import HistoryRoute from "./HistoryRoute";

type Props = { pass: DemoPass; index: number; onOpen: () => void };

export default function HistoryCard({ pass, index, onOpen }: Props) {
  const destination = countryOf(pass.trip.destination);
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date(pass.createdAt))
    .replaceAll("-", ".");
  const medications = pass.trip.items.flatMap((item) => {
    const medication = medicationOf(item.medicationId);
    return medication ? [medication] : [];
  });
  const blue = index % 2 === 1;

  return (
    <article
      aria-label={`${destination?.name ?? pass.trip.destination} ${date} 검색 기록`}
      className="flex min-w-0 flex-col drop-shadow-pass-ticket"
    >
      <TicketEdge side="top" blue={blue}>
        <h2 className="m-0 text-base/6 font-bold tracking-[1px]">
          조회일 : <time dateTime={pass.createdAt}>{date}</time>
        </h2>
      </TicketEdge>
      <div className="bg-white px-5 pt-[23px] pb-[30px] [mask-image:radial-gradient(circle_at_0_100%,transparent_8px,#000_8.5px),radial-gradient(circle_at_100%_100%,transparent_8px,#000_8.5px)] [mask-composite:intersect]">
        <HistoryRoute trip={pass.trip} />
        <div className="mt-4">
          <HistoryCounts medications={medications} />
        </div>
      </div>
      <div className="relative flex min-h-[241px] flex-1 flex-col bg-white px-5 pt-7 pb-6 [mask-image:radial-gradient(circle_at_0_0,transparent_8px,#000_8.5px),radial-gradient(circle_at_100%_0,transparent_8px,#000_8.5px)] [mask-composite:intersect]">
        <div
          aria-hidden="true"
          className="absolute inset-x-5 top-0 border-0 border-t-2 border-dashed border-pass-line"
        />

        <div className="mb-2.5 flex items-center justify-between gap-2 text-xs/5">
          <h3 className="m-0 text-xs/5 font-bold">검색한 의약품 목록</h3>
          <span className="text-pass-blue">총 {medications.length}종</span>
        </div>
        <ul className="m-0 list-none p-0">
          {medications.map((medication) => {
            const presentation = historyStatuses[historyStatusOf(medication)];
            return (
              <li
                key={medication.id}
                className="flex min-h-[37px] items-center justify-between gap-2 border-0 border-b border-solid border-pass-line py-2 text-xs/5 last:border-b-0"
              >
                <span className="min-w-0 font-medium break-keep">
                  {medication.name}
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px]/4 font-semibold ${presentation.badge}`}
                >
                  {presentation.label}
                </span>
              </li>
            );
          })}
        </ul>
        <button
          type="button"
          onClick={onOpen}
          aria-label={`${destination?.name ?? pass.trip.destination} ${date} 조회 기록 결과 다시 보기`}
          data-action="조회 기록 결과 다시 보기"
          className={
            textButtonClassName +
            " mt-auto min-h-11 self-end rounded-md border-0 bg-transparent px-0 pt-4 pb-0 text-xs/5 font-semibold text-[#2d5185] hover:underline mobile:px-2 mobile:py-3"
          }
        >
          결과 다시 보기 →
        </button>
      </div>
      <TicketEdge side="bottom" blue={blue} />
    </article>
  );
}
