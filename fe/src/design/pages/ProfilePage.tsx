import { useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { useDemo } from "../model/useDemo";
import { ClearHistoryDialog, EditNameDialog } from "./ProfileDialogs";

function ProfilePage() {
  const {
    session,
    profileName,
    histories,
    caution,
    setCaution,
    logout,
    resetTrip,
    notify,
  } = useDemo();
  const [dialog, setDialog] = useState<"name" | "clear" | null>(null);
  const navigate = useNavigate();

  if (session !== "member") return <Navigate to="/" replace />;

  function leave() {
    logout();
    resetTrip();
    navigate("/");
  }

  function toggleCaution() {
    setCaution(!caution);
    notify(
      caution
        ? "주의 상태의 추가 강조를 껐어요."
        : "주의 상태를 더 강조해 표시해요."
    );
  }

  return (
    <div className="mx-auto mt-4 w-[calc(100%-2rem)] max-w-[832px] pb-16 text-pass-navy">
      <h1 className="mt-0 mb-6 font-display text-[32px] font-bold mobile:text-[28px]">
        내 정보
      </h1>
      <section
        className="overflow-hidden rounded-[24px] bg-white shadow-pass"
        aria-labelledby="profile-settings-title"
      >
        <header className="flex min-h-[114px] items-center gap-4 bg-linear-to-br from-pass-navy to-pass-night px-7 py-6 text-white mobile:flex-wrap mobile:px-5">
          <div className="grid size-16 shrink-0 place-items-center rounded-[18px] border border-solid border-white/25 bg-white/15 font-display text-[27px]">
            {profileName.slice(0, 1)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="mt-0 mb-1 text-[11px] font-bold tracking-[1.4px] text-[#9fc8eb]">
              PASSENGER NAME
            </p>
            <h2 className="m-0 wrap-anywhere text-xl font-bold">
              {profileName}
            </h2>
            <p className="mt-1 mb-0 text-xs text-white/65">
              traveler@yakgwa.kr
            </p>
          </div>
          <div className="flex items-center gap-3 mobile:ml-20 mobile:flex-wrap compact:ml-0">
            <div className="rounded-[18px] border border-solid border-white/15 bg-white/10 px-4 py-2.5 text-center">
              <p className="m-0 text-[10px] text-[#9fc8eb]">SAVED PASSES</p>
              <p className="mt-1 mb-0 font-display text-xl font-bold">
                {histories.length}건
              </p>
            </div>
            <button
              type="button"
              className="min-h-9 rounded-full border-0 bg-white px-4 py-2 text-xs font-bold text-pass-navy hover:bg-pass-bg"
              onClick={() => setDialog("name")}
              data-action="이름 수정 열기"
            >
              이름 수정
            </button>
          </div>
        </header>
        <div className="px-7 py-7 mobile:px-5">
          <h2
            id="profile-settings-title"
            className="mt-0 mb-4 text-sm font-bold"
          >
            조회 기본 설정
          </h2>
          <div className="flex items-center justify-between gap-4 border-0 border-b border-solid border-pass-line py-4 mobile:items-start">
            <div>
              <h3 className="mt-0 mb-1 text-xs font-bold">출발 국가</h3>
              <p className="m-0 text-[11px]/[1.7] text-pass-muted">
                조회 티켓에서 출발 국가를 선택합니다.
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-pass-bg px-3 py-2 text-xs">
              직접 선택
            </span>
          </div>
          <div className="flex items-center justify-between gap-4 pt-6 pb-3">
            <div>
              <h3 className="mt-0 mb-1 text-xs font-bold">
                주의 상태 강조 알림
              </h3>
              <p className="m-0 text-[11px]/[1.7] text-pass-muted">
                사전 승인·서류 필요와 반입 금지 상태를 더 강조합니다.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={caution}
              aria-label="주의 상태 강조 알림"
              className={`min-h-9 shrink-0 rounded-full border border-solid px-4 py-2 text-xs font-bold transition-colors ${caution ? "border-pass-navy bg-pass-navy text-white" : "border-pass-line bg-pass-bg text-pass-muted"}`}
              onClick={toggleCaution}
              data-action="주의 상태 강조 변경"
            >
              {caution ? "켜짐" : "꺼짐"}
            </button>
          </div>
        </div>
      </section>

      <section
        className="mt-6 rounded-[24px] border border-solid border-pass-line bg-white p-7 mobile:p-5"
        aria-labelledby="profile-account-title"
      >
        <h2 id="profile-account-title" className="mt-0 mb-4 text-sm font-bold">
          기록 및 계정 관리
        </h2>
        <div className="grid gap-4">
          <div className="flex items-center justify-between gap-4 rounded-[16px] border border-solid border-pass-line bg-pass-bg px-4 py-4 mobile:flex-wrap">
            <div>
              <h3 className="mt-0 mb-1 text-xs font-bold">검색 기록 초기화</h3>
              <p className="m-0 text-[11px]/[1.7] text-pass-muted">
                저장된 보딩패스 조회 기록 {histories.length}건을 모두
                삭제합니다.
              </p>
            </div>
            <button
              type="button"
              className="min-h-10 shrink-0 rounded-full border border-solid border-pass-coral bg-[#fce9e4] px-4 py-2 text-xs font-semibold text-[#c84d33] hover:bg-[#f8d7ce] disabled:cursor-not-allowed disabled:opacity-45"
              onClick={() => setDialog("clear")}
              disabled={histories.length === 0}
              data-action="기록 초기화 확인 열기"
            >
              기록 초기화
            </button>
          </div>
          <div className="flex items-center justify-between gap-4 rounded-[16px] border border-solid border-pass-line bg-pass-bg px-4 py-4 mobile:flex-wrap">
            <div>
              <h3 className="mt-0 mb-1 text-xs font-bold">로그아웃</h3>
              <p className="m-0 text-[11px]/[1.7] text-pass-muted">
                로그아웃하고 시작 화면으로 이동합니다.
              </p>
            </div>
            <button
              type="button"
              className="min-h-10 shrink-0 rounded-full border-0 bg-pass-navy px-5 py-2 text-xs font-semibold text-white hover:bg-pass-night"
              onClick={leave}
              data-action="로그아웃"
            >
              로그아웃
            </button>
          </div>
        </div>
      </section>
      {dialog === "name" && <EditNameDialog onClose={() => setDialog(null)} />}
      {dialog === "clear" && (
        <ClearHistoryDialog onClose={() => setDialog(null)} />
      )}
    </div>
  );
}

export default ProfilePage;
