const assessedAtFormat = new Intl.DateTimeFormat("ko-KR", {
  dateStyle: "medium",
  timeStyle: "short",
});

export function AssessedAt({ value }: { value: string }) {
  return (
    <time dateTime={value}>{assessedAtFormat.format(new Date(value))}</time>
  );
}
