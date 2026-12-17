import { createContext, useContext } from "react";

type LandingTransitionContextValue = {
  enterLookup: () => void;
  openLandingLogin: () => void;
  returnToLanding: () => void;
};

export const LandingTransitionContext =
  createContext<LandingTransitionContextValue | null>(null);

export function useLandingTransition() {
  return useContext(LandingTransitionContext);
}
