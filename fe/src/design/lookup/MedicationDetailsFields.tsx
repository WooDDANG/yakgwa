import { useState } from "react";
import { textActionClassName } from "../components/controlStyles";
import DemoIcon from "../components/DemoIcon";
import { describeMedication } from "../../features/medication-search/format";
import { medicationOf } from "../model/catalog";
import type { DemoMedication, DemoTrip, TripMedication } from "../model/types";
import MedicationDetailsDialog from "../results/MedicationDetailsDialog";
import { validQuantity } from "./validation";

type Props = {
  trip: DemoTrip;
  onChange: (items: TripMedication[]) => void;
};

function parsedQuantity(value: string): number {
  return /^[1-9]\d*$/.test(value) ? Number(value) : 0;
}

export default function MedicationDetailsFields({ trip, onChange }: Props) {
  const [detailMedication, setDetailMedication] =
    useState<DemoMedication | null>(null);

  function updateQuantity(medicationId: string, quantity: string) {
    onChange(
      trip.items.map((item) =>
        item.medicationId === medicationId ? { ...item, quantity } : item
      )
    );
  }

  function stepQuantity(item: TripMedication, delta: -1 | 1) {
    const current = parsedQuantity(item.quantity);
    const next = current + delta;
    updateQuantity(item.medicationId, next > 0 ? String(next) : "");
  }

  const items = trip.items
    .map((item) => ({ item, medication: medicationOf(item.medicationId) }))
    .filter(
      (
        entry
      ): entry is {
        item: TripMedication;
        medication: NonNullable<ReturnType<typeof medicationOf>>;
      } => Boolean(entry.medication)
    );

  if (!items.length) {
    return (
      <div className="mt-3 rounded-xl border border-dashed border-pass-line py-6 text-center">
        <DemoIcon name="pill" size={28} className="mx-auto text-pass-blue/60" />
        <p className="m-0 mt-2 text-xs text-pass-muted">
          STEP 2에서 가져갈 약을 먼저 담아 주세요.
        </p>
      </div>
    );
  }

  return (
    <div>
      <ul
        className="m-0 mt-3 grid list-none gap-2 p-0"
        aria-label="약 상세 정보 목록"
      >
        {items.map(({ item, medication }) => {
          const current = parsedQuantity(item.quantity);
          return (
            <li
              key={item.medicationId}
              className="flex items-center justify-between gap-3 rounded-xl border border-solid border-pass-line px-4 py-3 mobile:flex-wrap mobile:px-3"
            >
              <div className="min-w-0">
                <h3 className="m-0 text-sm font-bold text-pass-navy">
                  <button
                    type="button"
                    onClick={() =>
                      setDetailMedication({
                        id: medication.medicationId,
                        name: medication.productName,
                        ingredient: describeMedication(medication),
                        unit: item.unit ?? "",
                        status: "NO_RESTRICTION_FOUND",
                        displayLabel: "",
                        reason: "",
                        nextAction: "",
                        evidence: [],
                        imageUrl: medication.imageUrl,
                      })
                    }
                    data-action="상세 단계 약 정보 보기"
                    className={
                      textActionClassName +
                      " m-0 block max-w-full truncate border-0 bg-transparent p-0 text-left text-sm font-bold text-pass-navy hover:underline"
                    }
                  >
                    {medication.productName}
                  </button>
                </h3>
                <p className="m-0 mt-1 text-xs text-pass-muted">
                  {describeMedication(medication)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5 text-xs text-pass-muted">
                <button
                  type="button"
                  aria-label={medication.productName + " 수량 감소"}
                  disabled={current <= 0}
                  onClick={() => stepQuantity(item, -1)}
                  data-motion="none"
                  className="flex size-8 items-center justify-center rounded-lg border border-solid border-pass-line bg-white text-sm font-bold text-pass-navy hover:bg-pass-bg disabled:cursor-not-allowed disabled:opacity-40"
                >
                  -
                </button>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="수량"
                  aria-label={medication.productName + " 수량"}
                  value={item.quantity}
                  onChange={(event) =>
                    updateQuantity(item.medicationId, event.target.value)
                  }
                  aria-invalid={!validQuantity(item.quantity)}
                  className="h-8 w-14 rounded-lg border border-solid border-pass-line bg-white px-2 text-center text-sm text-pass-navy aria-invalid:border-pass-coral"
                />
                <button
                  type="button"
                  aria-label={medication.productName + " 수량 증가"}
                  onClick={() => stepQuantity(item, 1)}
                  data-motion="none"
                  className="flex size-8 items-center justify-center rounded-lg border border-solid border-pass-line bg-white text-sm font-bold text-pass-navy hover:bg-pass-bg"
                >
                  +
                </button>
                {item.unit && (
                  <span className="min-w-6 text-xs text-pass-muted">
                    {item.unit}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {detailMedication && (
        <MedicationDetailsDialog
          medication={detailMedication}
          onClose={() => setDetailMedication(null)}
        />
      )}
    </div>
  );
}
