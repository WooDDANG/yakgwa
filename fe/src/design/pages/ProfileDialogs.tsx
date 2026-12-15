import { useState } from "react";
import type { FormEvent } from "react";
import DesignModal from "../components/DesignModal";
import { useDemo } from "../model/useDemo";
import { darkButton, formInput, lightButton } from "./pageStyles";

export function EditNameDialog({ onClose }: { onClose: () => void }) {
  const { profileName, setProfileName, notify } = useDemo();
  const [name, setName] = useState(profileName);
  const [error, setError] = useState("");

  function submit(event: FormEvent<HTMLFormElement>, close: () => void) {
    event.preventDefault();
    if (!name.trim()) {
      setError("이름을 입력해 주세요.");
      return;
    }
    setProfileName(name.trim());
    notify("프로필을 수정했어요.");
    close();
  }

  return (
    <DesignModal title="프로필 편집" onClose={onClose}>
      {(close) => (
        <form onSubmit={(event) => submit(event, close)} className="grid gap-5">
          <label className="grid gap-2 text-sm font-semibold text-pass-navy">
            여행자 이름
            <input
              className={formInput}
              value={name}
              maxLength={20}
              autoComplete="off"
              onChange={(event) => {
                setName(event.target.value);
                setError("");
              }}
              aria-describedby={error ? "profile-name-error" : undefined}
            />
          </label>
          {error && (
            <p
              id="profile-name-error"
              role="alert"
              className="m-0 text-sm text-pass-coral"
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
  const { histories, clearHistory, notify } = useDemo();

  function confirm(close: () => void) {
    clearHistory();
    notify("검색 기록을 초기화했어요.");
    close();
  }

  return (
    <DesignModal title="검색 기록을 초기화할까요?" onClose={onClose}>
      {(close) => (
        <>
          <p className="mt-0 mb-6 text-sm/[1.8] text-pass-muted">
            저장된 보딩패스 {histories.length}건을 모두 삭제합니다. 초기화한
            기록은 되돌릴 수 없어요.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className={lightButton} onClick={close}>
              취소
            </button>
            <button
              type="button"
              className="min-h-11 rounded-full border-0 bg-pass-coral px-5 py-3 text-sm font-bold text-white hover:bg-[#de593d]"
              onClick={() => confirm(close)}
              data-action="전체 기록 삭제 확인"
            >
              모두 초기화
            </button>
          </div>
        </>
      )}
    </DesignModal>
  );
}

export function WithdrawDialog({
  onClose,
  onConfirm,
}: {
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <DesignModal title="회원 탈퇴를 진행할까요?" onClose={onClose}>
      {(close) => (
        <>
          <p className="mt-0 mb-6 text-sm/[1.8] text-pass-muted">
            예시 계정의 이름과 검색 기록을 초기화하고 로그아웃합니다. 실제
            계정이나 서버의 정보는 변경하지 않습니다.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className={lightButton} onClick={close}>
              취소
            </button>
            <button
              type="button"
              className="min-h-11 rounded-full border-0 bg-pass-coral px-5 py-3 text-sm font-bold text-white hover:bg-pass-coral-hover"
              onClick={onConfirm}
              data-action="예시 계정 탈퇴 확인"
            >
              탈퇴하기
            </button>
          </div>
        </>
      )}
    </DesignModal>
  );
}
