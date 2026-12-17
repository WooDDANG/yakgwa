import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import "./photo-search-loading.css";

export default function PhotoSearchLoading() {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return createPortal(
    <dialog ref={ref} className="photo-loading" aria-label="약 사진 분석 중">
      <div className="photo-runner" aria-hidden="true">
        <span className="photo-runner-shadow" />
        <span className="photo-runner-trail" />
        <div className="photo-runner-stride">
          <span className="photo-runner-leg photo-runner-back" />
          <span className="photo-runner-leg" />
          <span className="photo-runner-body" />
        </div>
      </div>
      <p
        role="status"
        className="mx-0 mt-1.5 mb-0 whitespace-nowrap font-body text-xs/4 font-semibold text-pass-ink"
      >
        사진 속 약을 찾고 있어요
        <span className="photo-loading-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      </p>
    </dialog>,
    document.body
  );
}
