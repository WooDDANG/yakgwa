import { countryOf, medicationOf } from "../model/fixtures";
import type { DemoTrip } from "../model/types";

export function validTravel(trip: DemoTrip) {
  const start = new Date(trip.startDate + "T00:00:00Z");
  const end = new Date(start.getTime() + (trip.stayDays - 1) * 86_400_000);
  return (
    Boolean(trip.purpose) &&
    /^\d{4}-\d{2}-\d{2}$/.test(trip.startDate) &&
    !Number.isNaN(start.getTime()) &&
    start.toISOString().slice(0, 10) === trip.startDate &&
    Number.isSafeInteger(trip.stayDays) &&
    trip.stayDays > 0 &&
    !Number.isNaN(end.getTime())
  );
}

export function validQuantity(value: string) {
  return (
    value === "" ||
    (/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)))
  );
}

export function validItems(trip: DemoTrip) {
  return (
    trip.items.length > 0 &&
    trip.items.every(
      (item) =>
        Boolean(medicationOf(item.medicationId)) && validQuantity(item.quantity)
    ) &&
    new Set(trip.items.map((item) => item.medicationId)).size ===
      trip.items.length
  );
}

export function readyTrip(trip: DemoTrip) {
  return Boolean(
    trip.mode &&
    countryOf(trip.origin) &&
    countryOf(trip.destination) &&
    (trip.mode === "simple" || validTravel(trip)) &&
    validItems(trip)
  );
}
