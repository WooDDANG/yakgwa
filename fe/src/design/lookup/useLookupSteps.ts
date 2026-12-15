import { useState } from "react";
import type { DemoTrip } from "../model/types";
import { readyTrip } from "./validation";
import { isDeferredStep, stepMessage, stepsFor } from "./lookupSteps";
import type { LookupStepId } from "./lookupSteps";

export function useLookupSteps(
  trip: DemoTrip,
  notify: (message: string, tone: "error") => void
) {
  const steps = stepsFor();
  const [active, setActive] = useState<LookupStepId | null>(() =>
    readyTrip(trip) ? "items" : "route"
  );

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
    setActive((current) => (current === id ? null : id));
  }

  return {
    steps,
    active,
    open,
    validateThrough,
    progress: steps.filter(
      ({ id }) => !isDeferredStep(id) && !stepMessage(id, trip)
    ).length,
  };
}
