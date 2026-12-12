import type { DemoTrip } from "./types";

// 간략 검색에서 받지 않은 여행 정보는 결과와 기록의 요약에도 노출하지 않는다.
export function travelSummaryOf(trip: DemoTrip) {
  return trip.mode === "simple"
    ? "간략 검색"
    : `${trip.purpose} ${trip.stayDays}일`;
}
