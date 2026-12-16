import type { DemoTrip } from "./types";

export function travelSummaryOf(trip: DemoTrip) {
  return trip.purpose && trip.stayDays > 0
    ? `${trip.purpose} ${trip.stayDays}일`
    : "";
}
