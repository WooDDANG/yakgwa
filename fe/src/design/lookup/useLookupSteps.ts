import { useState } from "react";
import type { DemoTrip, SearchMode } from "../model/types";
import { readyTrip } from "./validation";
import { isDeferredStep, stepMessage, stepsFor } from "./lookupSteps";
import type { LookupStepId } from "./lookupSteps";

export function useLookupSteps(
  trip: DemoTrip,
  change: (patch: Partial<DemoTrip>) => void,
  notify: (message: string, tone: "error") => void
) {
  const steps = stepsFor(trip.mode);
  const [active, setActive] = useState<LookupStepId | null>(() =>
    !trip.mode ? null : readyTrip(trip) ? "items" : "route"
  );
  const [completed, setCompleted] = useState<LookupStepId[]>(() =>
    readyTrip(trip)
      ? ["route", ...(trip.mode === "detailed" ? ["travel" as const] : [])]
      : []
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

  function next(id: LookupStepId) {
    if (!validateThrough(id)) return;
    setCompleted((previous) =>
      previous.includes(id) ? previous : [...previous, id]
    );
    const index = steps.findIndex((step) => step.id === id);
    const following = steps[index + 1];
    setActive(following && !isDeferredStep(following.id) ? following.id : null);
  }

  function open(id: LookupStepId) {
    if (isDeferredStep(id)) return;
    const index = steps.findIndex((step) => step.id === id);
    if (index > 0 && !validateThrough(steps[index - 1].id)) return;
    setActive((previous) => (previous === id ? null : id));
  }

  return {
    steps,
    active,
    completed,
    chooseMode,
    next,
    open,
    validateThrough,
    progress: active ? steps.findIndex((step) => step.id === active) + 1 : 0,
  };
}
