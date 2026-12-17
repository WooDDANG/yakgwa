import { useEffect } from "react";
import DesignPattern from "../components/DesignPattern";
import { cloudArtwork } from "./background/skyArtwork";
import "./landing-transition.css";

const DOWN_CURTAIN_DURATION_MS = 1920;
const UP_CURTAIN_DURATION_MS = 1160;

const curtainStars = Array.from({ length: 56 }, (_, index) => ({
  x: ((index * 37 + 11) % 94) + 3,
  y: ((index * 53 + 7) % 94) + 3,
  size: 1.5 + ((index * 19) % 4) * 0.5,
}));

const backClouds = [
  {
    art: cloudArtwork[0],
    className: "-left-[16%] bottom-[-8vh] w-[54vw] mobile:w-[86vw]",
  },
  {
    art: cloudArtwork[2],
    className: "left-[10%] bottom-[-11vh] w-[52vw] mobile:w-[82vw]",
  },
  {
    art: cloudArtwork[1],
    className: "left-[36%] bottom-[-7vh] w-[54vw] mobile:w-[84vw]",
  },
  {
    art: cloudArtwork[3],
    className: "left-[60%] bottom-[-11vh] w-[54vw] mobile:w-[84vw]",
  },
  {
    art: cloudArtwork[0],
    className: "-right-[18%] bottom-[-9vh] w-[56vw] mobile:w-[88vw]",
  },
];

const frontClouds = [
  {
    art: cloudArtwork[1],
    className: "-left-[18%] bottom-[-18vh] w-[58vw] mobile:w-[92vw]",
  },
  {
    art: cloudArtwork[3],
    className: "left-[8%] bottom-[-22vh] w-[56vw] mobile:w-[88vw]",
  },
  {
    art: cloudArtwork[0],
    className: "left-[34%] bottom-[-17vh] w-[58vw] mobile:w-[90vw]",
  },
  {
    art: cloudArtwork[2],
    className: "left-[58%] bottom-[-21vh] w-[58vw] mobile:w-[90vw]",
  },
  {
    art: cloudArtwork[1],
    className: "-right-[20%] bottom-[-19vh] w-[60vw] mobile:w-[92vw]",
  },
];

export default function LandingTransitionCurtain({
  direction,
  onDone,
}: {
  direction: "down" | "up";
  onDone: () => void;
}) {
  useEffect(() => {
    const duration =
      direction === "up" ? UP_CURTAIN_DURATION_MS : DOWN_CURTAIN_DURATION_MS;
    const timer = window.setTimeout(onDone, duration);
    return () => window.clearTimeout(timer);
  }, [direction, onDone]);

  return (
    <div
      aria-hidden="true"
      data-direction={direction}
      className="landing-curtain pointer-events-none fixed inset-0 z-50 overflow-hidden"
    >
      <div className="landing-curtain-sky absolute inset-0 overflow-hidden text-white">
        {curtainStars.map((star, index) => (
          <span
            key={"curtain-star-" + index}
            style={{
              left: `${star.x}%`,
              top: `${star.y}%`,
              width: `${star.size}px`,
              height: `${star.size}px`,
            }}
            className="absolute rounded-full bg-white/60"
          />
        ))}
        <img
          src="/images/design/sky/moon.png"
          alt=""
          draggable={false}
          className="absolute top-[calc(26.4%-270px)] left-[calc(79%-270px)] h-[540px] w-[540px] max-w-none mobile:top-[calc(19%-150px)] mobile:left-[calc(80%-150px)] mobile:h-[300px] mobile:w-[300px]"
        />
        <div className="absolute inset-x-0 top-0 z-20 mx-auto flex w-[calc(100%-2rem)] max-w-[1088px] items-center pt-6 pb-5 mobile:pt-4">
          <span className="inline-flex box-border h-[42px] shrink-0 items-center gap-3 rounded-full border border-solid border-pass-line bg-white px-4 text-pass-navy shadow-sm mobile:h-10 mobile:gap-2 mobile:px-3">
            <img
              src="/images/design/yakgwa-logo.png"
              alt=""
              width={148}
              height={43}
              className="block h-auto w-[76px] mobile:w-[68px]"
            />
            <span className="border-0 border-l border-solid border-pass-line pl-2 text-[11px] font-bold">
              약과
            </span>
          </span>
        </div>
        <div className="relative mx-auto box-border flex min-h-dvh w-[calc(100%-2rem)] max-w-[640px] flex-col items-center justify-center pt-24 pb-32 text-center mobile:pt-40 mobile:pb-40">
          <p className="m-0 font-display text-[64px]/[1.2] font-bold tracking-[-2px] mobile:text-[52px]">
            약과
          </p>
          <p className="mt-4 mb-0 text-lg/[1.5] font-semibold text-white/90 mobile:text-base">
            출입국 의약품 반입 조회 서비스
          </p>
          <p className="mt-2 mb-0 text-sm/[1.7] break-keep text-pass-focus mobile:text-[13px]">
            여행 국가와 체류 기간, 복용 중인 약을 보딩패스에 담아
            <br className="mobile:hidden" /> 출국 전 반입 기준과 필요한 절차를
            확인하세요.
          </p>
          <div className="mt-10 grid w-full max-w-[320px] gap-3">
            <span className="relative isolate flex min-h-12 items-center justify-center overflow-hidden rounded-full bg-pass-coral px-5 py-3 text-sm font-bold text-white">
              <DesignPattern tone="coral" />
              <span>로그인하고 기록 저장하기</span>
            </span>
            <span className="flex min-h-[50px] items-center justify-center rounded-full border border-solid border-white/25 bg-transparent px-5 py-3 text-sm font-semibold text-white">
              비회원으로 바로 시작하기
            </span>
          </div>
        </div>
      </div>
      <div className="landing-curtain-clouds-back absolute inset-0">
        {backClouds.map((cloud, index) => (
          <img
            key={"back-" + index}
            src={cloud.art.src}
            alt=""
            draggable={false}
            className={`absolute h-auto max-w-none grayscale brightness-95 ${cloud.className}`}
          />
        ))}
      </div>
      <div className="landing-curtain-clouds-front absolute inset-0">
        {frontClouds.map((cloud, index) => (
          <img
            key={"front-" + index}
            src={cloud.art.src}
            alt=""
            draggable={false}
            className={`absolute h-auto max-w-none grayscale brightness-110 ${cloud.className}`}
          />
        ))}
      </div>
    </div>
  );
}
