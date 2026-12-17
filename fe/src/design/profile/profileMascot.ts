export const PROFILE_MASCOTS = [
  {
    id: "profile-mascot",
    label: "기본 약과 마스코트",
    src: "/images/design/profile-mascot.png",
    src2x: "/images/design/profile-mascotx2.png",
  },
  {
    id: "profile-mascot_2",
    label: "약과 마스코트 2",
    src: "/images/design/profile-mascot_2.png",
    src2x: "/images/design/profile-mascot_2x2.png",
  },
  {
    id: "profile-mascot_3",
    label: "약과 마스코트 3",
    src: "/images/design/profile-mascot_3.png",
    src2x: "/images/design/profile-mascot_3x2.png",
  },
  {
    id: "profile-mascot_4",
    label: "약과 마스코트 4",
    src: "/images/design/profile-mascot_4.png",
    src2x: "/images/design/profile-mascot_4x2.png",
  },
] as const;

export type ProfileMascotId = (typeof PROFILE_MASCOTS)[number]["id"];

export const DEFAULT_PROFILE_MASCOT: ProfileMascotId = "profile-mascot";

const STORAGE_PREFIX = "yakgwa:profile-mascot:";
let preloadedMascots: HTMLImageElement[] | null = null;

export function preloadProfileMascots(): void {
  if (preloadedMascots || typeof Image === "undefined") return;
  preloadedMascots = PROFILE_MASCOTS.flatMap((option) => [
    option.src,
    option.src2x,
  ]).map((src) => {
    const image = new Image();
    image.src = src;
    image.decode?.().catch(() => {});
    return image;
  });
}

export function resolveProfileMascot(
  value: string | null | undefined
): ProfileMascotId {
  return value && isProfileMascotId(value) ? value : DEFAULT_PROFILE_MASCOT;
}

function isProfileMascotId(value: string | null): value is ProfileMascotId {
  return PROFILE_MASCOTS.some((option) => option.id === value);
}

function storageKey(email: string): string {
  return `${STORAGE_PREFIX}${email.trim().toLowerCase()}`;
}

export function profileMascotSrc(id: ProfileMascotId): string {
  return (
    PROFILE_MASCOTS.find((option) => option.id === id)?.src ??
    PROFILE_MASCOTS[0].src
  );
}

export function profileMascot2xSrc(id: ProfileMascotId): string {
  return (
    PROFILE_MASCOTS.find((option) => option.id === id)?.src2x ??
    PROFILE_MASCOTS[0].src2x
  );
}

export function loadProfileMascot(email: string): ProfileMascotId {
  if (!email) return DEFAULT_PROFILE_MASCOT;
  try {
    const saved = window.localStorage.getItem(storageKey(email));
    return isProfileMascotId(saved) ? saved : DEFAULT_PROFILE_MASCOT;
  } catch {
    return DEFAULT_PROFILE_MASCOT;
  }
}

export function saveProfileMascot(email: string, id: ProfileMascotId): void {
  if (!email) return;
  try {
    window.localStorage.setItem(storageKey(email), id);
  } catch {
    // 저장소 접근이 제한된 환경에서는 현재 세션 상태만 유지한다.
  }
}
