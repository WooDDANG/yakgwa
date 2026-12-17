import { useEffect, useRef, useState } from "react";
import { preloadAllMedications } from "../../features/medication-search/useMedicationResults";
import DesignModal from "../components/DesignModal";
import LookupRouteArtwork from "./LookupRouteArtwork";
import LookupTicketHeading from "./LookupTicketHeading";
import { useDemo } from "../model/useDemo";
import type { DemoTrip } from "../model/types";
import { darkButton, lightButton } from "../pages/pageStyles";
import { DestinationFields } from "./JourneyFields";
import MedicationDetailsFields from "./MedicationDetailsFields";
import MedicationFields from "./MedicationFields";
import StepSection from "./StepSection";
import TicketFooter from "./TicketFooter";
import { readyTrip } from "./validation";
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
  const { trip, setTrip, notify, profileMascot } = useDemo();
  useEffect(() => {
    preloadAllMedications();
  }, []);
  const sceneRef = useRef<HTMLElement>(null);
  const transition = useLookupTransition(sceneRef);
  const flow = useLookupSteps(trip, notify);
  const ready = readyTrip(trip);
  const [confirmSkipDetails, setConfirmSkipDetails] = useState(false);
  const [detailsConfirmed, setDetailsConfirmed] = useState(false);
  const missingDetails = Boolean(stepMessage("details", trip));
  const detailsCompleted = detailsConfirmed || !missingDetails;
  const completedCount =
    flow.progress + (detailsConfirmed && missingDetails ? 1 : 0);

  function change(patch: Partial<DemoTrip>) {
    if ("items" in patch) setDetailsConfirmed(false);
    setTrip((previous) => ({ ...previous, ...patch }));
  }

  function lookup() {
    if (transition.running || !flow.validateThrough("items")) return;
    if (missingDetails && !detailsConfirmed) {
      setConfirmSkipDetails(true);
      return;
    }
    transition.start();
  }

  function confirmLookup(close: () => void) {
    setDetailsConfirmed(true);
    close();
    transition.start();
  }

  return (
    <section
      ref={sceneRef}
      data-phase={transition.phase}
      className="pass-lookup-root mx-auto mt-24 w-[calc(100%-2rem)] max-w-[660px] pb-16 text-pass-ink mobile:mt-16 mobile:pt-0"
      aria-labelledby="lookup-title"
      aria-busy={transition.running}
    >
      <LookupLoadingHeading running={transition.running} />
      <div className="pass-lookup-stage relative isolate">
        <div
          className="pass-ticket relative z-10 mx-auto rounded-[25px] drop-shadow-pass-ticket"
          inert={transition.running}
          aria-hidden={transition.running || undefined}
        >
          <div className="pass-ticket-paper relative isolate z-10">
            <TicketSurface part="body" />
            <LookupTicketHeading
              step={transition.running ? flow.steps.length : completedCount}
              total={flow.steps.length}
              mascot={profileMascot}
            />
            <LookupRouteArtwork trip={trip} loading={transition.running} />
            <div className="pass-lookup-fields">
              <div
                data-lookup-scroll="true"
                role="region"
                aria-label="여정 및 약 입력"
                tabIndex={0}
                className={`box-border h-[500px] overflow-x-hidden overflow-y-auto overscroll-contain px-6 pt-0 [scrollbar-gutter:stable] [scrollbar-width:thin] mobile:h-auto mobile:overflow-visible mobile:overscroll-auto mobile:px-4 mobile:[scrollbar-gutter:auto] ${transition.running && transition.phase !== "collecting" ? "invisible" : ""}`}
              >
                <div className="grid grid-cols-1 pb-[60px] mobile:pb-10">
                  {flow.steps.map(({ id, title }, index) => (
                    <StepSection
                      key={id}
                      index={index + 1}
                      title={title}
                      summary={
                        id === "details" &&
                        detailsConfirmed &&
                        !stepSummary(id, trip)
                          ? "입력 완료"
                          : stepSummary(id, trip)
                      }
                      open={flow.active === id}
                      completed={
                        id === "details"
                          ? detailsCompleted
                          : !isDeferredStep(id) && !stepMessage(id, trip)
                      }
                      openLabel={
                        id === "items" && trip.items.length
                          ? trip.items.length + "개 담김"
                          : id === "details" && detailsCompleted
                            ? "입력 완료"
                            : isDeferredStep(id)
                              ? ""
                              : "입력 중"
                      }
                      onOpen={() => flow.open(id)}
                    >
                      {id === "route" && (
                        <DestinationFields trip={trip} onChange={change} />
                      )}
                      {id === "items" && (
                        <MedicationFields
                          trip={trip}
                          onChange={(items) => change({ items })}
                          notify={notify}
                        />
                      )}
                      {id === "details" && (
                        <MedicationDetailsFields
                          trip={trip}
                          onChange={(items) => change({ items })}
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
          className="pass-lookup-envelope absolute top-[55px] inset-x-0 z-20 mx-auto w-full max-w-[320px] mobile:top-10"
        >
          <PouchSkeleton />
        </div>
      </div>
      <LookupLoadingProgress
        progress={transition.progress}
        running={transition.running}
      />
      {confirmSkipDetails && (
        <DesignModal
          title="수량 없이 조회할까요?"
          onClose={() => setConfirmSkipDetails(false)}
        >
          {(close) => (
            <>
              <p className="m-0 text-sm/[1.7] text-pass-ink">
                입력하지 않은 약 상세 정보(수량)가 있어요. 그대로 조회할까요?
              </p>
              <p className="mt-2 mb-6 text-xs/[1.6] text-pass-muted">
                수량을 입력하지 않으면 정확한 반입 기준 확인이 어려울 수 있어요.
              </p>
              <div className="flex justify-end gap-2">
                <button type="button" className={lightButton} onClick={close}>
                  취소
                </button>
                <button
                  type="button"
                  className={darkButton}
                  onClick={() => confirmLookup(close)}
                  data-action="수량 미입력 조회 확인"
                >
                  확인
                </button>
              </div>
            </>
          )}
        </DesignModal>
      )}
    </section>
  );
}
