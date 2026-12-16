import type { CabinetMedication } from "./profilePreview";

export default function MedicationCabinetList({
  medications,
}: {
  medications: readonly CabinetMedication[];
}) {
  return (
    <ul className="m-0 grid list-none gap-4 p-0">
      {medications.map((medication) => (
        <li
          key={medication.id}
          className={`flex min-h-[34px] items-center justify-between gap-2 rounded-full border border-solid px-3 py-1.5 ${medication.warning ? "border-pass-coral" : "border-pass-line"}`}
        >
          <span className="min-w-0 wrap-anywhere text-xs font-semibold">
            {medication.name}
          </span>
          <span
            className={`shrink-0 text-[10px] ${medication.warning ? "font-semibold text-pass-deep-coral" : "text-pass-muted"}`}
          >
            {medication.detail}
          </span>
        </li>
      ))}
    </ul>
  );
}
