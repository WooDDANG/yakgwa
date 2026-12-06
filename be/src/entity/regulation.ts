type CalendarDate = string | Date;

function calendarDate(value: CalendarDate) {
  return typeof value === "string" ? value : value.toISOString().slice(0, 10);
}

export function isRegulationEffective(
  {
    effectiveFrom,
    effectiveTo,
  }: { effectiveFrom?: CalendarDate; effectiveTo?: CalendarDate | null },
  on: CalendarDate
) {
  const date = calendarDate(on);
  return (
    (!effectiveFrom || calendarDate(effectiveFrom) <= date) &&
    (!effectiveTo || calendarDate(effectiveTo) >= date)
  );
}
