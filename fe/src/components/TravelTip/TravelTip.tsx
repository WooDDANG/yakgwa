import { Link } from "react-router";
import Icon from "../Icon/Icon";

function TravelTip() {
  return (
    <aside
      className="mt-[50px] flex items-center justify-between gap-5 rounded-3xl bg-soft p-6 text-teal mobile:mt-7 mobile:p-5"
      aria-labelledby="travel-tip-title"
    >
      <div>
        <span className="inline-block rounded-full bg-mint px-3 py-1 text-xs/normal font-semibold text-teal">
          출입국 팁
        </span>
        <h2
          id="travel-tip-title"
          className="mt-[0.45rem] mb-[0.3rem] text-sm/normal font-semibold"
        >
          여행 전, 의약품 반입 준비사항 확인하기
        </h2>
        <p className="m-0 text-xs/[1.7] text-muted">
          약과 이용 방법과 출국 전 확인할 정보를 안내해 드려요.
        </p>
      </div>
      <Link
        className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-cyan no-underline hover:bg-mint"
        to="/guide"
        aria-label="출입국 안내 페이지로 이동"
      >
        <Icon name="arrow" size={21} />
      </Link>
    </aside>
  );
}

export default TravelTip;
