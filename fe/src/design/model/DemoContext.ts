import { createContext } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { DemoPass, DemoSession, DemoTrip } from "./types";

export type DemoContextValue = {
  session: DemoSession;
  profileName: string;
  setProfileName: (name: string) => void;
  enterGuest: () => void;
  login: (name?: string) => void;
  logout: () => void;
  trip: DemoTrip;
  setTrip: Dispatch<SetStateAction<DemoTrip>>;
  resetTrip: () => void;
  result: DemoPass | null;
  completeLookup: () => void;
  openPass: (pass: DemoPass) => void;
  histories: DemoPass[];
  removeHistory: (id: string) => void;
  clearHistory: () => void;
  caution: boolean;
  setCaution: (value: boolean) => void;
  notify: (message: string, tone?: "info" | "error") => void;
};
export const DemoContext = createContext<DemoContextValue | null>(null);
