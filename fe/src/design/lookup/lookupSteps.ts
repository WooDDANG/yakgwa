import type { DemoTrip } from "../model/types";
import { countryOf } from "../model/catalog";
import { validItems, validQuantity } from "./validation";

const detailedSteps = [
  { id: "route", title: "출발지 및 도착지" },
  { id: "items", title: "소지 예정 약 목록" },
  { id: "details", title: "약 소지 수량 입력" },
] as const;

export type LookupStepId = (typeof detailedSteps)[number]["id"];

export function stepsFor() {
  return detailedSteps;
}

export function isDeferredStep(_id: LookupStepId) {
  return false;
}

export function stepMessage(id: LookupStepId, trip: DemoTrip) {
  if (id === "route") {
    if (!countryOf(trip.origin)) return "출발 국가를 선택해 주세요.";
    if (!countryOf(trip.destination)) return "도착 국가를 선택해 주세요.";
  }
  if (id === "items" && !validItems(trip))
    return "조회할 약을 한 개 이상 담아 주세요.";
  if (id === "details") {
    if (
      !trip.items.length ||
      !trip.items.every(
        (item) => item.quantity !== "" && validQuantity(item.quantity)
      )
    ) {
      return "약 수량을 입력해 주세요.";
    }
  }
  return "";
}

export function stepSummary(id: LookupStepId, trip: DemoTrip) {
  const origin = countryOf(trip.origin);
  const destination = countryOf(trip.destination);
  if (id === "route")
    return origin && destination
      ? origin.code3 + " → " + destination.code3
      : "";
  if (id === "items") return "의약품 " + trip.items.length + "종";
  if (id === "details") {
    const count = trip.items.filter(
      (item) => item.quantity !== "" && validQuantity(item.quantity)
    ).length;
    return count ? `수량 ${count}종 입력` : "";
  }
  return "";
}
