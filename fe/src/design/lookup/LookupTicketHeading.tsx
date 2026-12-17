import {
  DEFAULT_PROFILE_MASCOT,
  profileMascot2xSrc,
  type ProfileMascotId,
} from "../profile/profileMascot";

export default function LookupTicketHeading({
  step,
  total,
  mascot = DEFAULT_PROFILE_MASCOT,
}: {
  step: number;
  total: number;
  mascot?: ProfileMascotId;
}) {
  return (
    <header className="relative flex items-center justify-between gap-3 px-8 pt-9 pb-3 mobile:px-6 mobile:pt-8">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0 right-0 h-7 w-[44%] rounded-tr-[25px] bg-pass-fold [clip-path:polygon(0_0,100%_0,100%_100%,15%_100%)]"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-14 right-8 h-[84px] w-[104px] overflow-hidden mobile:-top-10 mobile:right-5 mobile:h-[68px] mobile:w-[82px]"
      >
        <img
          src={profileMascot2xSrc(mascot)}
          alt=""
          className="block h-[132px] w-full -scale-x-100 object-contain object-top mobile:h-[108px]"
        />
      </span>
      <h1
        id="lookup-title"
        className="m-0 flex min-w-0 items-center gap-3 font-display text-[32px]/[1.5] font-bold tracking-tight mobile:gap-2 mobile:text-[24px] compact:text-[21px]"
      >
        <span
          aria-hidden="true"
          className="inline-flex h-[17px] w-[34px] shrink-0 -rotate-[35deg] overflow-hidden rounded-full bg-pass-coral mobile:h-[13px] mobile:w-[26px]"
        >
          <span className="w-1/2 bg-pass-deep-coral" />
        </span>
        의약품 반입 조회
      </h1>
      <span className="pass-ticket-step shrink-0 self-end pb-1 font-pass-label text-xs font-bold text-pass-alert mobile:text-[10px]">
        완료 STEP {step} / {total}
      </span>
    </header>
  );
}
