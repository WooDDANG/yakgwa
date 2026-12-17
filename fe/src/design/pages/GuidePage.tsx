import { useNavigate } from "react-router";
import DemoIcon from "../components/DemoIcon";
import { useDemo } from "../model/useDemo";
import { darkButton } from "./pageStyles";

const steps = [
  {
    number: "01",
    title: "보딩패스에 여정 · 약 담기",
    description:
      "여행 국가와 방문 목적, 체류 기간을 입력하고 가져갈 약을 검색해 목록에 담아 주세요.",
    className: "bg-pass-bg text-pass-ink",
  },
  {
    number: "02",
    title: "티켓 절취선 뜯고 조회",
    description:
      "완성된 티켓에서 입력한 내용을 확인하고, 하단의 조회 버튼을 눌러 주세요.",
    className: "bg-pass-guide-tint text-pass-guide-warning",
  },
  {
    number: "03",
    title: "약 봉투 & 판정 상세 확인",
    description:
      "약 봉투별 판정 상태를 확인하고, 봉투를 눌러 이유와 필요한 절차를 살펴보세요.",
    className: "bg-pass-navy text-white",
  },
];

function GuidePage() {
  const navigate = useNavigate();
  const { session, enterGuest } = useDemo();

  function startLookup() {
    if (!session) enterGuest();
    navigate("/lookup");
  }

  return (
    <div className="mx-auto mt-8 w-[calc(100%-2rem)] max-w-[1088px] pb-16 text-pass-ink">
      <section
        className="flex items-center justify-between gap-10 rounded-[26px] bg-linear-to-br from-pass-navy to-pass-night px-10 py-10 text-white shadow-pass tablet:gap-6 tablet:px-7 mobile:flex-col mobile:items-start mobile:px-6 mobile:py-8"
        aria-labelledby="guide-title"
      >
        <div className="max-w-[660px]">
          <h1
            id="guide-title"
            className="m-0 font-display text-[clamp(1.75rem,2.5vw,2.25rem)] leading-[1.25] font-bold tracking-[-0.5px] break-keep mobile:text-[27px]"
          >
            출국 전, 내 약의 반입 기준을
            <br className="mobile:hidden" /> 한눈에 확인하세요
          </h1>
          <p className="mt-4 mb-0 text-sm/[1.9] break-keep text-white/75">
            약과(YAKGWA)는 개인 여행자를 위해 의약품 성분과 방문 국가별 규정을
            대조해 사전 확인 참고 정보를 제공하는 서비스입니다. 보딩패스와 약
            봉투에 여행에 필요한 정보를 담았습니다.
          </p>
        </div>
        <div className="flex min-h-[176px] w-[224px] shrink-0 flex-col items-center justify-center rounded-[18px] border border-solid border-white/20 bg-white/10 px-5 py-7 text-center mobile:min-h-0 mobile:w-full mobile:flex-row mobile:gap-5 mobile:py-5">
          <div className="grid size-14 place-items-center rounded-[15px] bg-pass-panel text-pass-info">
            <DemoIcon name="plane" size={27} />
          </div>
          <div>
            <p className="mt-3 mb-1 text-lg font-bold tracking-[3px] mobile:mt-0">
              YAK<span className="text-pass-alert">G</span>WA
            </p>
            <span className="text-xs text-[#9fc8eb]">
              출입국 의약품 반입 조회
            </span>
          </div>
        </div>
      </section>

      <section className="mt-8" aria-labelledby="guide-steps-title">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2
            id="guide-steps-title"
            className="m-0 font-display text-[23px] font-bold"
          >
            이렇게 사용해요
          </h2>
          <span className="text-xs font-bold text-pass-info">HOW IT WORKS</span>
        </div>
        <div className="relative grid grid-cols-3 gap-8 before:absolute before:top-1/2 before:right-0 before:left-0 before:-z-10 before:border-0 before:border-t-2 before:border-dashed before:border-pass-blue/50 tablet:gap-4 mobile:grid-cols-1">
          {steps.map((step) => (
            <article
              key={step.number}
              className="rounded-[18px] border border-solid border-pass-line bg-pass-panel px-6 py-7 shadow-[0_2px_3px_#13233a05]"
            >
              <span
                className={`inline-block rounded-full px-3 py-1 text-xs font-bold ${step.className}`}
              >
                STEP {step.number}
              </span>
              <h3 className="mt-3 mb-2 text-base font-bold">{step.title}</h3>
              <p className="m-0 text-xs/[1.8] break-keep text-pass-muted">
                {step.description}
              </p>
            </article>
          ))}
        </div>
      </section>

      <div className="mt-7 grid grid-cols-2 gap-6 mobile:grid-cols-1">
        <section
          className="rounded-[20px] border border-solid border-pass-line bg-pass-panel p-6"
          aria-labelledby="guide-features-title"
        >
          <h2
            id="guide-features-title"
            className="mt-0 mb-3 font-display text-xl font-bold"
          >
            주요 제공 기능
          </h2>
          <ul className="m-0 grid list-none gap-3 p-0 text-xs/[1.7] text-pass-muted">
            <li className="flex gap-2">
              <span className="mt-[6px] size-1.5 shrink-0 rounded-full bg-pass-coral" />
              의약품별 판정 상태와 다음 행동 확인
            </li>
            <li className="flex gap-2">
              <span className="mt-[6px] size-1.5 shrink-0 rounded-full bg-pass-blue" />
              공식 근거와 적용 범위, 판정 한계 확인
            </li>
            <li className="flex gap-2">
              <span className="mt-[6px] size-1.5 shrink-0 rounded-full bg-pass-navy" />
              조회 기록을 보딩패스 형태로 다시 확인
            </li>
          </ul>
        </section>
        <section
          className="rounded-[20px] border border-solid border-pass-line bg-transparent p-6"
          aria-labelledby="guide-notice-title"
        >
          <span className="text-[11px] font-bold tracking-[1.8px] text-pass-alert">
            NOTICE
          </span>
          <h2
            id="guide-notice-title"
            className="mt-3 mb-3 font-display text-xl font-bold"
          >
            이용 전 참고해 주세요
          </h2>
          <p className="m-0 text-xs/[1.8] break-keep text-pass-muted">
            약과의 조회 결과는 출국 전 확인을 위한 참고 정보이며 공식 통관
            허가를 보장하지 않습니다. 적용 범위와 판정 한계를 함께 확인하고,
            필요한 경우 해당 국가의 공식 기관에 문의해 주세요.
          </p>
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              className={darkButton + " min-h-9 py-2 text-xs"}
              onClick={startLookup}
              data-action="안내에서 조회 시작"
            >
              지금 조회하러 가기 <span aria-hidden="true">→</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

export default GuidePage;
