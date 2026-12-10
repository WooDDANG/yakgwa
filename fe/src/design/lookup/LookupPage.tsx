import { useRef } from "react";
import LookupRouteArtwork from "./LookupRouteArtwork";
import LookupTicketHeading from "./LookupTicketHeading";
import { useDemo } from "../model/useDemo";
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
import { readyTrip, validItems } from "./validation";
import { isDeferredStep, stepMessage, stepSummary } from "./lookupSteps";
import { useLookupSteps } from "./useLookupSteps";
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
  const flow = useLookupSteps(trip, change, notify);
  const ready = readyTrip(trip);

  function change(patch: Partial<DemoTrip>) {
    setTrip((previous) => ({ ...previous, ...patch }));
  }

  function lookup() {
    if (!transition.running && flow.validateThrough("items"))
      transition.start();
  }

  return (
    <section
      ref={sceneRef}
      data-phase={transition.phase}
      className="pass-lookup-root mx-auto mt-8 w-[calc(100%-2rem)] max-w-[660px] pb-16 text-pass-navy mobile:mt-3 mobile:pt-0"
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
            <LookupTicketHeading
              step={flow.progress}
              total={flow.steps.length}
            />
            <LookupRouteArtwork trip={trip} />
            <div className="pass-lookup-fields">
              <div
                data-lookup-scroll={trip.mode ? "true" : undefined}
                role={trip.mode ? "region" : undefined}
                aria-label={trip.mode ? "여정 및 약 입력" : undefined}
                tabIndex={trip.mode ? 0 : undefined}
                className={`px-6 pt-0 mobile:px-4 ${trip.mode ? "box-border h-[500px] overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-gutter:stable] [scrollbar-width:thin] mobile:h-[420px]" : ""}`}
              >
                <SearchModeFields
                  open={!trip.mode || flow.active === "route"}
                  mode={trip.mode}
                  onChange={flow.chooseMode}
                />
                {trip.mode ? (
                  <div className="grid pb-[60px] mobile:pb-10">
                    {flow.steps.map(({ id, title }, index) => (
                      <StepSection
                        key={id}
                        index={index + 1}
                        title={title}
                        summary={stepSummary(id, trip)}
                        open={flow.active === id}
                        completed={
                          !stepMessage(id, trip) &&
                          (flow.completed.includes(id) ||
                            (id === "items" && validItems(trip)))
                        }
                        disabled={isDeferredStep(id)}
                        openLabel={
                          id === "items" && trip.items.length
                            ? trip.items.length + "개 담김"
                            : "입력 중"
                        }
                        onOpen={() => flow.open(id)}
                      >
                        {id === "route" && (
                          <>
                            <DestinationFields trip={trip} onChange={change} />
                            <button
                              type="button"
                              className={nextButtonClassName}
                              onClick={() => flow.next("route")}
                            >
                              여정 확인 · 다음 단계 →
                            </button>
                          </>
                        )}
                        {id === "travel" && (
                          <>
                            <TravelFields trip={trip} onChange={change} />
                            <button
                              type="button"
                              className={nextButtonClassName}
                              onClick={() => flow.next("travel")}
                            >
                              체류 기간 확인 · 다음 단계 →
                            </button>
                          </>
                        )}
                        {id === "items" && (
                          <MedicationFields
                            trip={trip}
                            onChange={(items) => change({ items })}
                            notify={notify}
                          />
                        )}
                      </StepSection>
                    ))}
                    {trip.mode === "simple" && (
                      <p className="m-0 mt-28 px-1 text-right text-[10px]/[1.8] text-pass-slate mobile:mt-12">
                        * 간략 검색은 관련 사항을 안내만 드리므로 상세 검색을
                        이용하시는 것을 권장합니다.
                      </p>
                    )}
                  </div>
                ) : (
                  <div
                    aria-hidden="true"
                    className="h-[196px] border-0 border-t border-dotted border-pass-line"
                  />
                )}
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
