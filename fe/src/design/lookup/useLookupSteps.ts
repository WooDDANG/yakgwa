import { useState } from "react";
import type { DemoTrip, SearchMode } from "../model/types";
import { readyTrip } from "./validation";
import { stepMessage, stepsFor } from "./lookupSteps";
import type { LookupStepId } from "./lookupSteps";

export function useLookupSteps(
  trip: DemoTrip,
  change: (patch: Partial<DemoTrip>) => void,
  notify: (message: string, tone: "error") => void
) {
  const steps = stepsFor(trip.mode);
  const [active, setActive] = useState<LookupStepId>(() =>
    readyTrip(trip) ? "items" : "route"
  );

  function chooseMode(mode: SearchMode) {
    change({ mode });
    setActive("route");
  }

  function validateThrough(id: LookupStepId) {
    const last = steps.findIndex((step) => step.id === id);
    for (const step of steps.slice(0, last + 1)) {
      const message = stepMessage(step.id, trip);
      if (message) {
        setActive(step.id);
        notify(message, "error");
        return false;
      }
    }
    return true;
  }

  function open(id: LookupStepId) {
    setActive(id);
  }

  return {
    steps,
    active,
    chooseMode,
    open,
    validateThrough,
    progress: steps.findIndex((step) => step.id === active) + 1,
  };
}
