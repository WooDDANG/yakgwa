import { useState } from "react";
import { useNavigate } from "react-router";
import DesignPattern from "../components/DesignPattern";
import LoginDialog from "./LoginDialog";
import { useDemo } from "../model/useDemo";
import ProfileAccount from "../profile/ProfileAccount";
import ProfileCollections from "../profile/ProfileCollections";
import ProfileIdentity from "../profile/ProfileIdentity";
import ProfilePassport from "../profile/ProfilePassport";
import {
  ClearHistoryDialog,
  EditNameDialog,
  WithdrawDialog,
} from "./ProfileDialogs";

function ProfilePage() {
  const {
    session,
    profileName,
    setProfileName,
    histories,
    clearHistory,
    setCaution,
    logout,
    notify,
  } = useDemo();
  const [dialog, setDialog] = useState<
    "name" | "clear" | "withdraw" | "login" | null
  >(null);
  const navigate = useNavigate();

  const member = session === "member";

  function leave() {
    logout();
    navigate("/");
  }

  function withdraw() {
    clearHistory();
    setProfileName("김여행");
    setCaution(true);
    leave();
    notify("예시 계정의 프로필과 조회 기록을 초기화했어요.");
  }

  return (
    <div className="mx-auto mt-4 w-[calc(100%-2rem)] max-w-[832px] pb-16 text-pass-navy mobile:mt-2 mobile:pb-8">
      <h1 className="sr-only">내 정보</h1>
      <ProfilePassport side="top">
        {member ? (
          <>
            <ProfileIdentity
              name={profileName}
              onEdit={() => setDialog("name")}
            />
            <ProfileCollections />
          </>
        ) : (
          <div className="flex min-h-[320px] flex-col items-center justify-center gap-8 text-center mobile:min-h-[300px] mobile:gap-6">
            <h2 className="m-0 text-2xl font-bold mobile:text-xl">
              로그인이 필요한 서비스입니다.
            </h2>
            <button
              type="button"
              onClick={() => setDialog("login")}
              data-action="내 정보 로그인 열기"
              className="relative isolate min-h-12 w-full max-w-[300px] overflow-hidden rounded-full border-0 bg-pass-coral px-4 text-sm font-bold text-white hover:bg-pass-coral-hover"
            >
              <DesignPattern tone="coral" />
              로그인하고 기록 저장하기
            </button>
          </div>
        )}
      </ProfilePassport>
      <ProfilePassport side="bottom">
        <ProfileAccount
          historyCount={member ? histories.length : 0}
          member={member}
          onClear={() => setDialog("clear")}
          onLogout={leave}
          onWithdraw={() => setDialog("withdraw")}
          onSupport={(label) => notify(`${label} 화면을 준비 중이에요.`)}
        />
      </ProfilePassport>
      {dialog === "login" && (
        <LoginDialog
          onClose={() => setDialog(null)}
          returnTo="/profile"
          preserveTrip
        />
      )}
      {dialog === "name" && <EditNameDialog onClose={() => setDialog(null)} />}
      {dialog === "clear" && (
        <ClearHistoryDialog onClose={() => setDialog(null)} />
      )}
      {dialog === "withdraw" && (
        <WithdrawDialog onClose={() => setDialog(null)} onConfirm={withdraw} />
      )}
    </div>
  );
}

export default ProfilePage;
