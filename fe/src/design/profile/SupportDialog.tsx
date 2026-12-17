import DesignModal from "../components/DesignModal";
import { darkButton } from "../pages/pageStyles";
import InquiryForm from "./InquiryForm";
import type { SupportItem } from "./supportItems";

export default function SupportDialog({
  item,
  onClose,
}: {
  item: SupportItem;
  onClose: () => void;
}) {
  return (
    <DesignModal title={item.title} onClose={onClose}>
      {(close) =>
        item.id === "inquiry" ? (
          <InquiryForm />
        ) : (
          <div className="grid gap-5 break-keep">
            {item.sections.map(([heading, body]) => (
              <section key={heading}>
                <h3 className="m-0 text-base font-bold text-pass-ink">
                  {heading}
                </h3>
                <p className="mt-1 mb-0 text-sm/[1.75] text-pass-secondary">
                  {body}
                </p>
              </section>
            ))}
            <button type="button" className={darkButton} onClick={close}>
              확인
            </button>
          </div>
        )
      }
    </DesignModal>
  );
}
