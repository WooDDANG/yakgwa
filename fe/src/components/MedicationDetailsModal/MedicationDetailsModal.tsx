import Modal from "../Modal/Modal";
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
    { label: "의약품", value: medication.name },
    { label: "성분", value: medication.ingredient },
    ...(medication.category
      ? [{ label: "분류", value: medication.category }]
      : []),
  ];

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
      <p className="mt-4 mb-0 text-sm/[1.8] text-muted">
        화면 확인을 위한 예시 의약품 정보입니다.
      </p>
    </Modal>
  );
}

export default MedicationDetailsModal;
