export default function ResultDialogFooter({
  onClose,
}: {
  onClose: () => void;
}) {
  return (
    <div className="flex justify-end pt-5 pb-8 mobile:pt-4 mobile:pb-4">
      <button
        type="button"
        onClick={onClose}
        className="min-h-[34px] min-w-[106px] rounded-full border-0 bg-pass-navy px-7 py-[7px] text-sm/5 font-bold text-white hover:bg-pass-night mobile:min-h-11"
      >
        닫기
      </button>
    </div>
  );
}
