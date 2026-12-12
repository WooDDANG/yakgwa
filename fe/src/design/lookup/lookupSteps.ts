import type { DemoTrip } from "../model/types";
import { countryOf } from "../model/fixtures";
import { validItems, validTravel } from "./validation";

const routeStep = { id: "route", title: "출발지 및 도착지" } as const;
const travelStep = { id: "travel", title: "여행 신분 및 체류 기간" } as const;
const itemsStep = { id: "items", title: "소지 예정 약 목록" } as const;
const detailedSteps = [
  routeStep,
  travelStep,
  itemsStep,
  { id: "details", title: "약 상세 정보" },
  { id: "documents", title: "보유 서류 정보" },
] as const;

export type LookupStepId = (typeof detailedSteps)[number]["id"];

export function stepsFor(mode: DemoTrip["mode"]) {
  return mode === "simple" ? [routeStep, itemsStep] : detailedSteps;
}

export function isDeferredStep(id: LookupStepId) {
  return id === "details" || id === "documents";
}

export function stepMessage(id: LookupStepId, trip: DemoTrip) {
  if (id === "route") {
    if (!trip.mode) return "검색 방식을 선택해 주세요.";
    if (!countryOf(trip.origin)) return "출발 국가를 선택해 주세요.";
    if (!countryOf(trip.destination)) return "도착 국가를 선택해 주세요.";
  }
  if (id === "travel" && !validTravel(trip))
    return "여행 신분과 1일 이상의 체류 기간을 확인해 주세요.";
  if (id === "items" && !validItems(trip))
    return "조회할 약을 한 개 이상 담아 주세요.";
  return "";
}

export function stepSummary(id: LookupStepId, trip: DemoTrip) {
  const origin = countryOf(trip.origin);
  const destination = countryOf(trip.destination);
  if (id === "route")
    return origin && destination
      ? origin.code3 + " → " + destination.code3
      : "";
  if (id === "travel") return trip.purpose + " · " + trip.stayDays + "일";
  if (id === "items") return "의약품 " + trip.items.length + "종";
  return "";
}
