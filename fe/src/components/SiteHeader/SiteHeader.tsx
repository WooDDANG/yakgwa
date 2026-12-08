import { Link } from "react-router";

function SiteHeader() {
  return (
    <header className="bg-white shadow-header">
      <div className="mx-auto flex min-h-[94px] w-[calc(100%-3rem)] max-w-page items-center justify-between gap-4 mobile:min-h-[76px]">
        <Link
          className="inline-flex shrink-0 items-center no-underline"
          to="/"
          aria-label="약과 조회 페이지"
        >
          <img
            className="block h-auto w-[188px] mobile:w-[150px]"
            src={`${import.meta.env.BASE_URL}images/logo.svg`}
            width="188"
            height="52"
            alt="약과"
          />
        </Link>
        <span className="inline-block rounded-full bg-mint px-3 py-1 text-[13px]/[14px] font-[350] tracking-[0.2px] whitespace-nowrap text-teal mobile:max-w-[138px] mobile:text-center mobile:text-xs/[1.4] mobile:break-keep mobile:whitespace-normal">
          여행 의약품 출입국 조회 서비스
        </span>
      </div>
    </header>
  );
}

export default SiteHeader;
