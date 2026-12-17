import {
  DEFAULT_PROFILE_MASCOT,
  profileMascotSrc,
  type ProfileMascotId,
} from "./profileMascot";

export default function ProfileIdentity({
  name,
  email,
  mascot = DEFAULT_PROFILE_MASCOT,
  onEdit,
}: {
  name: string;
  email: string;
  mascot?: ProfileMascotId;
  onEdit: () => void;
}) {
  return (
    <header className="flex min-h-24 items-start gap-[30px] mobile:flex-wrap mobile:gap-4">
      <div className="flex h-24 w-[92px] shrink-0 items-center justify-center rounded bg-pass-bg shadow-sm mobile:h-20 mobile:w-[76px]">
        <img
          src={profileMascotSrc(mascot)}
          alt="약과 마스코트"
          className="h-[88px] w-[77px] object-contain mobile:h-[74px] mobile:w-16"
        />
      </div>
      <div className="min-w-0 flex-1 self-center">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h2 className="m-0 wrap-anywhere text-xl font-bold">{name}</h2>
          <span className="font-pass-label text-xs font-semibold text-pass-muted">
            MY PASSPORT
          </span>
        </div>
        <p className="mt-1.5 mb-1 text-xs text-pass-muted mobile:break-all">
          {email}
        </p>
      </div>
      <button
        type="button"
        onClick={onEdit}
        data-action="프로필 편집 열기"
        className="inline-flex min-h-[34px] shrink-0 items-center justify-center gap-2 rounded-full border-0 bg-pass-action px-4 text-xs font-bold text-white hover:bg-pass-action-hover mobile:w-full mobile:basis-full mobile:min-h-11"
      >
        프로필 편집
        <img src="/images/design/profile-edit.svg" alt="" className="size-4" />
      </button>
    </header>
  );
}
