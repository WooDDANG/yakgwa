import Modal from "../Modal/Modal";
import { formatStrengths } from "../../features/medication-search/format";
import type { Medication } from "../../features/medication-search/types";

type MedicationDetailsModalProps = {
  medication: Medication;
  onClose: () => void;
};

function MedicationDetailsModal({
  medication,
  onClose,
}: MedicationDetailsModalProps) {
  const details = [
    { label: "의약품", value: medication.productName },
    { label: "성분·함량", value: formatStrengths(medication) },
    { label: "제형", value: medication.dosageForm },
    { label: "업체", value: medication.manufacturer },
    { label: "분류", value: medication.category },
  ].filter(
    (detail): detail is { label: string; value: string } =>
      typeof detail.value === "string" && detail.value.length > 0
  );

  return (
    <Modal title="의약품 상세보기" onClose={onClose}>
      <dl className="m-0">
        {details.map(({ label, value }) => (
          <div
            key={label}
            className="grid grid-cols-[76px_minmax(0,1fr)] gap-4 border-0 border-b border-solid border-soft py-3"
          >
            <dt className="text-muted">{label}</dt>
            <dd className="m-0 wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}

export default MedicationDetailsModal;
