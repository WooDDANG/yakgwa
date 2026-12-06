import Icon from "../Icon/Icon";
import {
  describeMedication,
  medicationUnits,
} from "../../features/medication-search/format";
import type { QuantityInput } from "../../features/medication-search/useMedicationSearch";
import type { Medication } from "../../features/medication-search/types";

type MedicationListProps = {
  medications: Medication[];
  quantityOf: (medication: Medication) => QuantityInput;
  onQuantityChange: (
    medication: Medication,
    change: Partial<QuantityInput>
  ) => void;
  onRemove: (id: string) => void;
  onDetails: (medication: Medication) => void;
};

const thumbnailClassName =
  "size-12 shrink-0 rounded-[13px] border border-solid border-border bg-soft mobile:h-[46px] mobile:w-[42px]";

function MedicationImage({ medication }: { medication: Medication }) {
  if (medication.imageUrl) {
    return (
      <img
        className={`${thumbnailClassName} object-cover`}
        src={medication.imageUrl}
        alt={`${medication.productName} 제품 사진`}
      />
    );
  }

  return (
    <span
      className={`${thumbnailClassName} grid place-items-center`}
      role="img"
      aria-label="제품 사진 없음"
    >
      <Icon name="pill" size={26} />
    </span>
  );
}

const fieldClassName =
  "min-h-10 rounded-xl border border-solid border-border bg-white px-2.5 text-sm/normal text-ink";

// 소지 수량과 단위. 비워 두면 수량 없이 판정한다.
function QuantityField({
  medication,
  value,
  onChange,
}: {
  medication: Medication;
  value: QuantityInput;
  onChange: (change: Partial<QuantityInput>) => void;
}) {
  const units = medicationUnits(medication);
  return (
    <div className="flex items-center gap-1.5">
      <input
        type="number"
        min={1}
        step={1}
        inputMode="numeric"
        placeholder="수량"
        aria-label={`${medication.productName} 수량`}
        className={`${fieldClassName} w-20`}
        value={value.quantity}
        onChange={(event) => onChange({ quantity: event.target.value })}
      />
      {units.length > 1 ? (
        <select
          aria-label={`${medication.productName} 단위`}
          className={fieldClassName}
          value={value.unit}
          onChange={(event) => onChange({ unit: event.target.value })}
        >
          {units.map((unit) => (
            <option key={unit} value={unit}>
              {unit}
            </option>
          ))}
        </select>
      ) : (
        <span className="text-sm/normal text-muted">{value.unit}</span>
      )}
    </div>
  );
}

function MedicationList({
  medications,
  quantityOf,
  onQuantityChange,
  onRemove,
  onDetails,
}: MedicationListProps) {
  return (
    <section className="flex-1" aria-labelledby="medication-list-title">
      <header className="mb-3 flex items-center justify-between gap-4 mobile:flex-col mobile:items-start mobile:gap-[0.35rem]">
        <h2
          id="medication-list-title"
          className="m-0 flex items-center gap-2.5 text-base/6 font-semibold"
        >
          추가한 약 목록{" "}
          <span
            className="min-w-[38px] rounded-full bg-mint px-[0.6rem] py-[0.15rem] text-center text-xs/6 font-medium text-teal"
            aria-live="polite"
          >
            {medications.length}개
          </span>
        </h2>
        <p className="m-0 text-xs/normal text-muted">
          상세보기로 성분 정보를 확인하세요
        </p>
      </header>
      {medications.length > 0 ? (
        <ul className="m-0 grid list-none gap-3 p-0">
          {medications.map((medication) => (
            <li
              key={medication.medicationId}
              className="flex min-h-[82px] items-center gap-3 rounded-[17px] border border-solid border-border bg-white px-4 py-[15px] mobile:flex-wrap mobile:gap-2.5 mobile:p-3"
            >
              <MedicationImage medication={medication} />
              <div className="min-w-0 flex-1 mobile:basis-[calc(100%-52px)]">
                <h3 className="m-0 text-sm/5 font-semibold">
                  {medication.productName}
                </h3>
                <p className="m-0 mt-[0.15rem] text-xs/[18px] font-normal wrap-anywhere text-muted">
                  {describeMedication(medication)}
                </p>
              </div>
              <div className="flex items-center gap-3 mobile:w-full mobile:justify-end">
                <QuantityField
                  medication={medication}
                  value={quantityOf(medication)}
                  onChange={(change) => onQuantityChange(medication, change)}
                />
                <button
                  type="button"
                  className="min-h-10 rounded-full border border-solid border-border bg-white px-4 py-[0.55rem] text-sm/normal font-semibold whitespace-nowrap text-teal hover:border-teal hover:bg-mint"
                  aria-label={`${medication.productName} 상세보기`}
                  onClick={() => onDetails(medication)}
                >
                  상세보기
                </button>
                <button
                  type="button"
                  className="min-h-10 shrink-0 rounded-full border-0 bg-danger-bg px-4 py-[0.55rem] text-sm/normal font-semibold whitespace-nowrap text-danger hover:bg-[color-mix(in_srgb,var(--color-danger-bg)_90%,var(--color-danger))]"
                  aria-label={`${medication.productName} 제거`}
                  onClick={() => onRemove(medication.medicationId)}
                >
                  제거
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex min-h-[220px] flex-col items-center justify-center rounded-[17px] border border-dashed border-border bg-surface px-4 py-8 text-center">
          <Icon name="pill" size={34} />
          <p className="mt-4 mb-[0.35rem] font-semibold">
            아직 추가한 약이 없어요.
          </p>
          <span className="text-sm/normal text-muted">
            위 검색창에서 여행에 가져갈 약을 찾아보세요.
          </span>
        </div>
      )}
    </section>
  );
}

export default MedicationList;
