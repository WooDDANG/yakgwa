import DesignModal from "../components/DesignModal";
import MedicationCabinetList from "./MedicationCabinetList";
import type { CabinetMedication } from "./profilePreview";

export default function MedicationCabinetDialog({
  medications,
  onClose,
}: {
  medications: readonly CabinetMedication[];
  onClose: () => void;
}) {
  return (
    <DesignModal
      title="내 복용약 보관함"
      onClose={onClose}
      description="실제 계정에 저장된 복용약이 아닌 디자인 예시입니다."
    >
      <p className="mt-0 mb-5 text-xs text-pass-muted">
        총 {medications.length}종의 복용약
      </p>
      <div
        role="region"
        aria-label="보관한 복용약 전체 목록"
        tabIndex={0}
        className="max-h-[min(420px,calc(100dvh-220px))] overflow-y-auto overscroll-contain pr-1 [scrollbar-width:thin]"
      >
        <MedicationCabinetList medications={medications} />
      </div>
    </DesignModal>
  );
}
