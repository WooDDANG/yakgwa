import type { DecisionStatus } from "../../features/assessment/types";

export type DemoSession = "guest" | "member" | null;
export type SearchMode = "simple" | "detailed" | null;
export type DemoCountry = {
  code: string;
  code3: string;
  name: string;
  city: string;
};
export type DemoMedication = {
  id: string;
  name: string;
  ingredient: string;
  unit: string;
  status: DecisionStatus;
  displayLabel: string;
  reason: string;
  nextAction: string;
};
export type TripMedication = { medicationId: string; quantity: string };
export type DemoTrip = {
  mode: SearchMode;
  origin: string;
  destination: string;
  purpose: string;
  stayDays: number;
  startDate: string;
  items: TripMedication[];
};
export type DemoPass = { id: string; trip: DemoTrip; createdAt: string };
