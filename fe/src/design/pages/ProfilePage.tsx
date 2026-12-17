import { useState } from "react";
import { useNavigate } from "react-router";
import { useLandingTransition } from "../motion/LandingTransitionContext";
import DesignPattern from "../components/DesignPattern";
import LoginDialog from "./LoginDialog";
import { useDemo } from "../model/useDemo";
import SupportDialog from "../profile/SupportDialog";
import type { SupportItem } from "../profile/supportItems";
import type { ProfileMascotId } from "../profile/profileMascot";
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
    sessionChecked,
    profileName,
    profileEmail,
    profileMascot,
    histories,
    logout,
  } = useDemo();
  const [dialog, setDialog] = useState<
    "name" | "clear" | "withdraw" | "login" | SupportItem | null
  >(null);
  const navigate = useNavigate();
  const transition = useLandingTransition();
  const [leaving, setLeaving] = useState(false);
  const [leavingSnapshot, setLeavingSnapshot] = useState<{
    name: string;
    email: string;
    mascot: ProfileMascotId;
    historyCount: number;
  } | null>(null);

  const member = session === "member";
  const shownMember = member || leavingSnapshot !== null;
  const shownName = leavingSnapshot?.name ?? profileName;
  const shownEmail = leavingSnapshot?.email ?? profileEmail;
  const shownMascot = leavingSnapshot?.mascot ?? profileMascot;
  const shownHistoryCount =
    leavingSnapshot?.historyCount ?? (member ? histories.length : 0);

  async function leave() {
    if (leaving) return;
    setLeaving(true);
    setLeavingSnapshot({
      name: profileName,
      email: profileEmail,
      mascot: profileMascot,
      historyCount: histories.length,
    });
    if (await logout()) {
      if (transition) transition.returnToLanding();
      else navigate("/");
    } else {
      setLeavingSnapshot(null);
      setLeaving(false);
    }
  }

  if (!sessionChecked) {
    return (
      <p role="status" className="mx-auto my-16 text-center text-pass-muted">
        로그인 정보를 확인하고 있어요.
      </p>
    );
  }

  return (
    <div className="mx-auto mt-16 w-[calc(100%-2rem)] max-w-[832px] pb-16 text-pass-ink mobile:mt-10 mobile:pb-8">
      <h1 className="sr-only">내 정보</h1>
      <ProfilePassport side="top">
        {shownMember ? (
          <>
            <ProfileIdentity
              name={shownName}
              email={shownEmail}
              mascot={shownMascot}
              onEdit={() => setDialog("name")}
            />
            <ProfileCollections />
          </>
        ) : (
          <div className="flex min-h-[320px] flex-col items-center justify-center gap-8 text-center mobile:min-h-[300px] mobile:gap-6">
            <h2 className="m-0 text-2xl font-bold text-pass-ink mobile:text-xl">
              로그인이 필요한 서비스입니다.
            </h2>
            <button
              type="button"
              onClick={() => setDialog("login")}
              data-button-tone="primary"
              data-action="내 정보 로그인 열기"
              className="relative isolate min-h-12 w-full max-w-[320px] overflow-hidden rounded-full border-0 bg-pass-coral px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-pass-coral-hover"
            >
              <DesignPattern tone="coral" />
              <span data-button-label>로그인하고 기록 저장하기</span>
            </button>
          </div>
        )}
      </ProfilePassport>
      <ProfilePassport side="bottom">
        <ProfileAccount
          historyCount={shownHistoryCount}
          member={shownMember}
          busy={leaving}
          onClear={() => setDialog("clear")}
          onLogout={() => void leave()}
          onWithdraw={() => setDialog("withdraw")}
          onSupport={setDialog}
        />
      </ProfilePassport>
      {dialog && typeof dialog === "object" && (
        <SupportDialog item={dialog} onClose={() => setDialog(null)} />
      )}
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
        <WithdrawDialog onClose={() => setDialog(null)} />
      )}
    </div>
  );
}

export default ProfilePage;
