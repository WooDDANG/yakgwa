const buttonClassName =
  "min-h-[34px] min-w-[106px] rounded-full border-0 px-7 py-[7px] text-sm/5 font-bold mobile:min-h-11";

export default function ResultDialogFooter({
  onClose,
  onRetry,
}: {
  onClose: () => void;
  onRetry?: () => void;
}) {
  return (
    <div className="flex justify-end gap-2 pt-5 pb-8 mobile:pt-4 mobile:pb-4">
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className={`${buttonClassName} bg-pass-panel text-pass-ink inset-ring inset-ring-pass-line hover:inset-ring-pass-ink`}
        >
          다시 시도
        </button>
      )}
      <button
        type="button"
        onClick={onClose}
        className={`${buttonClassName} bg-pass-action text-white hover:bg-pass-action-hover`}
      >
        닫기
      </button>
    </div>
  );
}
