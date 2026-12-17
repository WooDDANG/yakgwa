import AdminIcon from "../admin/AdminIcon";
import type { DemoMedication, DemoPass } from "../model/types";
import HistoryCard from "./HistoryCard";
import { useCardPaging } from "../components/useCardPaging";

type Props = {
  histories: DemoPass[];
  onOpen: (pass: DemoPass) => void;
  onDelete: (pass: DemoPass) => void;
  onSelectMedication: (medication: DemoMedication) => void;
};

export default function HistoryList({
  histories,
  onOpen,
  onDelete,
  onSelectMedication,
}: Props) {
  const { listRef, current, mobile, updatePage, movePage } = useCardPaging(
    histories.length
  );

  return (
    <div className="history-pager relative mobile:mx-auto mobile:w-full mobile:max-w-[360px]">
      {histories.length > 1 && (
        <>
          <button
            type="button"
            disabled={current <= 0}
            onClick={() => movePage(-1)}
            aria-label="이전 조회 기록"
            data-action="이전 조회 기록"
            className="hidden size-9 items-center justify-center rounded-full border border-solid border-pass-line bg-pass-panel/90 text-pass-ink shadow-sm transition-opacity disabled:pointer-events-none disabled:opacity-25 mobile:absolute mobile:top-1/2 mobile:left-0 mobile:z-10 mobile:flex mobile:-translate-y-1/2"
          >
            <AdminIcon name="chevron" size={18} className="rotate-90" />
          </button>
          <button
            type="button"
            disabled={current >= histories.length - 1}
            onClick={() => movePage(1)}
            aria-label="다음 조회 기록"
            data-action="다음 조회 기록"
            className="hidden size-9 items-center justify-center rounded-full border border-solid border-pass-line bg-pass-panel/90 text-pass-ink shadow-sm transition-opacity disabled:pointer-events-none disabled:opacity-25 mobile:absolute mobile:top-1/2 mobile:right-0 mobile:z-10 mobile:flex mobile:-translate-y-1/2"
          >
            <AdminIcon name="chevron" size={18} className="-rotate-90" />
          </button>
        </>
      )}
      <section
        ref={listRef}
        aria-label="조회 기록 목록"
        aria-describedby={mobile ? "history-swipe-help" : undefined}
        tabIndex={mobile ? 0 : undefined}
        onScroll={updatePage}
        onKeyDown={(event) => {
          if (!mobile || !["ArrowLeft", "ArrowRight"].includes(event.key))
            return;
          event.preventDefault();
          movePage(event.key === "ArrowRight" ? 1 : -1);
        }}
        className="grid grid-cols-3 items-stretch gap-x-5 gap-y-[30px] max-[960px]:grid-cols-2 mobile:-mx-3 mobile:flex mobile:snap-x mobile:snap-mandatory mobile:gap-0 mobile:overflow-x-auto mobile:overscroll-x-contain mobile:pb-6 mobile:[scrollbar-width:none] mobile:[&::-webkit-scrollbar]:hidden"
      >
        {histories.map((pass, index) => (
          <div
            key={pass.id}
            inert={mobile && index !== current}
            className="contents mobile:block mobile:min-w-0 mobile:box-border mobile:w-full mobile:shrink-0 mobile:snap-start mobile:snap-always mobile:px-3"
          >
            <HistoryCard
              pass={pass}
              index={index}
              onOpen={() => onOpen(pass)}
              onDelete={() => onDelete(pass)}
              onSelectMedication={onSelectMedication}
            />
          </div>
        ))}
      </section>
      <p id="history-swipe-help" className="sr-only">
        좌우로 쓸어 넘기거나 방향키를 눌러 조회 기록을 한 장씩 볼 수 있습니다.
      </p>
      <p
        role="status"
        aria-label={`전체 ${histories.length}개 중 ${current + 1}번째 조회 기록`}
        className="m-0 hidden text-center text-sm font-medium tabular-nums text-pass-muted mobile:block"
      >
        {current + 1}/{histories.length}
      </p>
    </div>
  );
}
