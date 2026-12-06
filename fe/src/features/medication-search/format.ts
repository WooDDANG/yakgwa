import type { Medication, MedicationStrength } from "./types";

// 예: paracetamol 500mg/tablet, ibuprofen 200mg/2 capsule
export function formatStrength({
  whoInn,
  amount,
  amountUnit,
  basisQuantity,
  basisUnit,
}: MedicationStrength) {
  if (amount === null) return whoInn;
  const basis =
    basisQuantity === "1" ? basisUnit : `${basisQuantity} ${basisUnit}`;
  return `${whoInn} ${amount}${amountUnit ?? ""}/${basis}`;
}

export function formatStrengths(medication: Medication) {
  return medication.strengths.map(formatStrength).join(", ");
}

// 이름이 같은 품목을 구분할 수 있도록 함량·제형·업체명을 한 줄로 보여 준다.
export function describeMedication(medication: Medication) {
  return [
    formatStrengths(medication),
    medication.dosageForm,
    medication.manufacturer,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** 수량을 셀 수 있는 단위(함량 기준 단위) 목록. 같은 단위는 한 번만 넣는다. */
export function medicationUnits(medication: Medication) {
  return [...new Set(medication.strengths.map(({ basisUnit }) => basisUnit))];
}
