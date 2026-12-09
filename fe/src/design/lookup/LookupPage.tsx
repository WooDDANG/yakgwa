import { useRef, useState } from "react";
import RouteArtwork from "../components/RouteArtwork";
import { useDemo } from "../model/useDemo";
import { countryOf } from "../model/fixtures";
import type { DemoTrip } from "../model/types";
import {
  DestinationFields,
  TravelFields,
  nextButtonClassName,
} from "./JourneyFields";
import MedicationFields from "./MedicationFields";
import SearchModeFields from "./SearchModeFields";
import StepSection from "./StepSection";
import TicketFooter from "./TicketFooter";
import { readyTrip, validItems, validTravel } from "./validation";
import TicketSurface from "./TicketSurface";
import {
  LookupLoadingHeading,
  LookupLoadingProgress,
} from "./LookupLoadingFeedback";
import PouchSkeleton from "./PouchSkeleton";
import { useLookupTransition } from "./useLookupTransition";
import "./loading-animations.css";

export default function LookupPage() {
  const { trip, setTrip, notify } = useDemo();
  const sceneRef = useRef<HTMLElement>(null);
  const transition = useLookupTransition(sceneRef);
  const routeFilled = Boolean(
    trip.mode && countryOf(trip.origin) && countryOf(trip.destination)
  );
  const [activeStep, setActiveStep] = useState(() =>
    readyTrip(trip) ? 2 : routeFilled ? 1 : 0
  );
  const [completed, setCompleted] = useState(() =>
    readyTrip(trip) ? 2 : routeFilled ? 1 : 0
  );
  const origin = countryOf(trip.origin);
  const destination = countryOf(trip.destination);
  const ready = readyTrip(trip);

  function change(patch: Partial<DemoTrip>) {
    setTrip((previous) => ({ ...previous, ...patch }));
  }

  function validateThrough(step: number) {
    const routeMessage = !trip.mode
      ? "검색 방식을 선택해 주세요."
      : !origin
        ? "출발 국가를 선택해 주세요."
        : !destination
          ? "도착 국가를 선택해 주세요."
          : "";
    const messages = [
      routeMessage,
      !validTravel(trip)
        ? "여행 신분과 1일 이상의 체류 기간을 확인해 주세요."
        : "",
      !validItems(trip) ? "조회할 약을 한 개 이상 담아 주세요." : "",
    ];
    // 앞 단계를 수정한 뒤 다른 완료 단계를 열어도 누락된 입력부터 안내한다.
    const invalidStep = messages.findIndex(
      (message, index) => index <= step && Boolean(message)
    );
    if (invalidStep < 0) return true;
    setActiveStep(invalidStep);
    notify(messages[invalidStep], "error");
    return false;
  }

  function next(step: number) {
    if (!validateThrough(step)) return;
    setCompleted((previous) => Math.max(previous, step + 1));
    setActiveStep(step + 1);
  }

  function lookup() {
    if (!transition.running && validateThrough(2)) transition.start();
  }

  const titles = [
    "출발지 및 도착지",
    "여행 신분 및 체류 기간",
    "소지할 약 목록 검색",
  ];
  const summaries = [
    origin && destination ? origin.code3 + " → " + destination.code3 : "",
    trip.purpose + " · " + trip.stayDays + "일",
    "의약품 " + trip.items.length + "종",
  ];

  return (
    <section
      ref={sceneRef}
      data-phase={transition.phase}
      className="pass-lookup-root mx-auto mt-8 w-[calc(100%-2rem)] max-w-[660px] py-4 pb-16 text-pass-navy mobile:mt-3 mobile:pt-0"
      aria-labelledby="lookup-title"
      aria-busy={transition.running}
    >
      <LookupLoadingHeading
        trip={trip}
        running={transition.running}
        pouchCopy={transition.pouchCopy}
      />
      <div className="pass-lookup-stage relative isolate">
        <div
          className="pass-ticket relative z-10 mx-auto rounded-[25px] drop-shadow-pass-ticket"
          inert={transition.running}
          aria-hidden={transition.running || undefined}
        >
          <div className="pass-ticket-paper relative isolate z-10">
            <TicketSurface part="body" />
            <header className="px-8 pt-7 pb-5 mobile:px-5">
              <p className="m-0 text-right text-[11px] font-bold tracking-widest text-pass-muted">
                YAKGWA PASS
              </p>
              <h1
                id="lookup-title"
                className="m-0 mt-2 font-display text-[30px] font-bold tracking-tight mobile:text-2xl"
              >
                의약품 반입 조회
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-pass-bg px-3 py-1 text-[11px] font-bold">
                  단계별 입력
                </span>
                <span className="pass-ticket-step rounded-full bg-pass-coral px-3.5 py-1 text-xs font-bold text-white">
                  STEP {activeStep + 1}/3
                </span>
              </div>
            </header>
            <RouteArtwork trip={trip} />
            <div className="pass-lookup-fields">
              <div className="px-6 py-6 mobile:px-4 mobile:py-4">
                <SearchModeFields
                  open={activeStep === 0}
                  mode={trip.mode}
                  onChange={(mode) => change({ mode })}
                />
                <div className="grid gap-3">
                  {titles.map((title, step) => (
                    <StepSection
                      key={title}
                      index={step + 1}
                      title={title}
                      summary={summaries[step]}
                      open={activeStep === step}
                      completed={
                        completed > step || (step === 2 && validItems(trip))
                      }
                      disabled={step > completed}
                      openLabel={
                        step === 2 && trip.items.length
                          ? trip.items.length + "개 담김"
                          : "입력 중"
                      }
                      onOpen={() => setActiveStep(step)}
                    >
                      {step === 0 && (
                        <>
                          <DestinationFields trip={trip} onChange={change} />
                          <button
                            type="button"
                            className={nextButtonClassName}
                            onClick={() => next(0)}
                          >
                            여정 확인 · 다음 단계 →
                          </button>
                        </>
                      )}
                      {step === 1 && (
                        <>
                          <TravelFields trip={trip} onChange={change} />
                          <button
                            type="button"
                            className={nextButtonClassName}
                            onClick={() => next(1)}
                          >
                            체류 기간 확인 · 다음 단계 →
                          </button>
                        </>
                      )}
                      {step === 2 && (
                        <MedicationFields
                          trip={trip}
                          onChange={(items) => change({ items })}
                          notify={notify}
                        />
                      )}
                    </StepSection>
                  ))}
                </div>
              </div>
            </div>
          </div>
          <TicketFooter
            trip={trip}
            ready={ready}
            loading={transition.running}
            onLookup={lookup}
          />
        </div>
        <div
          hidden
          className="pass-lookup-envelope absolute -top-[22px] inset-x-0 z-20 mx-auto w-full max-w-[440px] mobile:top-0"
        >
          <PouchSkeleton />
        </div>
      </div>
      <LookupLoadingProgress
        progress={transition.progress}
        running={transition.running}
        pouch={transition.phase === "envelope"}
      />
    </section>
  );
}
