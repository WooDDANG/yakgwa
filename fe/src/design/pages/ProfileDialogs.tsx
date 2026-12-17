import { useState } from "react";
import type { FormEvent } from "react";
import DesignModal from "../components/DesignModal";
import { useDemo } from "../model/useDemo";
import { PROFILE_MASCOTS } from "../profile/profileMascot";
import { darkButton, formInput, lightButton } from "./pageStyles";

export function EditNameDialog({ onClose }: { onClose: () => void }) {
  const {
    profileName,
    profileMascot,
    renameProfile,
    setProfileMascot,
    notify,
  } = useDemo();
  const [name, setName] = useState(profileName);
  const [mascot, setMascot] = useState(profileMascot);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>, close: () => void) {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) {
      setError("이름을 입력해 주세요.");
      return;
    }
    setBusy(true);
    const saved = await renameProfile(name.trim());
    setBusy(false);
    if (!saved) {
      setError("이름을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.");
      return;
    }
    if (mascot !== profileMascot) {
      setProfileMascot(mascot);
    }
    notify("프로필을 수정했어요.");
    close();
  }

  return (
    <DesignModal title="프로필 편집" onClose={onClose}>
      {(close) => (
        <form
          onSubmit={(event) => void submit(event, close)}
          className="grid gap-5"
        >
          <label className="grid gap-2 text-sm font-semibold text-pass-ink">
            여행자 이름
            <input
              className={formInput}
              value={name}
              maxLength={64}
              disabled={busy}
              autoComplete="off"
              onChange={(event) => {
                setName(event.target.value);
                setError("");
              }}
              aria-describedby={error ? "profile-name-error" : undefined}
            />
          </label>
          <fieldset className="m-0 grid gap-2 border-0 p-0">
            <legend className="p-0 text-sm font-semibold text-pass-ink">
              프로필 사진
            </legend>
            <div
              role="radiogroup"
              aria-label="프로필 사진"
              className="grid grid-cols-4 gap-2.5 mobile:grid-cols-2"
            >
              {PROFILE_MASCOTS.map((option) => {
                const selected = mascot === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={option.label}
                    disabled={busy}
                    onClick={() => setMascot(option.id)}
                    data-action={`프로필 사진 선택:${option.id}`}
                    className={`flex h-24 items-center justify-center rounded-xl p-2 transition-colors ${
                      selected
                        ? "border-2 border-solid border-pass-navy bg-pass-bg"
                        : "border border-solid border-pass-border bg-pass-panel hover:border-pass-muted"
                    }`}
                  >
                    <img
                      src={option.src}
                      alt={option.label}
                      className="h-16 w-14 object-contain"
                    />
                  </button>
                );
              })}
            </div>
          </fieldset>
          {error && (
            <p
              id="profile-name-error"
              role="alert"
              className="m-0 text-sm text-pass-alert"
            >
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className={lightButton} onClick={close}>
              취소
            </button>
            <button
              type="submit"
              className={darkButton}
              disabled={busy}
              data-action="이름 저장"
            >
              저장하기
            </button>
          </div>
        </form>
      )}
    </DesignModal>
  );
}

export function ClearHistoryDialog({ onClose }: { onClose: () => void }) {
  const { histories, clearHistory } = useDemo();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function confirm(close: () => void) {
    if (busy) return;
    setBusy(true);
    setError("");
    const cleared = await clearHistory();
    setBusy(false);
    if (cleared) close();
    else
      setError(
        "일부 기록을 지우지 못했어요. 남은 기록을 확인하고 다시 시도해 주세요."
      );
  }

  return (
    <DesignModal title="검색 기록을 초기화할까요?" onClose={onClose}>
      {(close) => (
        <>
          <p className="mt-0 mb-6 text-sm/[1.8] text-pass-muted">
            불러온 보딩패스 {histories.length}건을 모두 삭제합니다. 초기화한
            기록은 되돌릴 수 없어요.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className={lightButton} onClick={close}>
              취소
            </button>
            <button
              type="button"
              className="min-h-11 rounded-full border-0 bg-pass-coral px-5 py-3 text-sm font-bold text-white hover:bg-[#de593d]"
              disabled={busy}
              onClick={() => void confirm(close)}
              data-action="전체 기록 삭제 확인"
            >
              모두 초기화
            </button>
          </div>
          {error && (
            <p role="alert" className="mb-0 text-sm text-pass-alert">
              {error}
            </p>
          )}
        </>
      )}
    </DesignModal>
  );
}

export function WithdrawDialog({ onClose }: { onClose: () => void }) {
  return (
    <DesignModal title="회원 탈퇴" onClose={onClose}>
      {(close) => (
        <>
          <p className="mt-0 mb-6 text-sm/[1.8] text-pass-muted">
            회원 탈퇴는 준비 중입니다. 계정과 저장된 기록은 유지됩니다.
          </p>
          <div className="flex justify-end">
            <button type="button" className={lightButton} onClick={close}>
              확인
            </button>
          </div>
        </>
      )}
    </DesignModal>
  );
}
