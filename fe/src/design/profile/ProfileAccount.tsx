import { supportItems, type SupportItem } from "./supportItems";

export default function ProfileAccount({
  historyCount,
  member,
  busy = false,
  onClear,
  onLogout,
  onWithdraw,
  onSupport,
}: {
  historyCount: number;
  member: boolean;
  busy?: boolean;
  onClear: () => void;
  onLogout: () => void;
  onWithdraw: () => void;
  onSupport: (item: SupportItem) => void;
}) {
  const actions = [
    {
      title: "검색 기록 초기화",
      description: member
        ? `저장된 의약품 조회 내역 ${historyCount}건 삭제`
        : "로그인 후 검색 기록을 관리할 수 있어요",
      label: "초기화",
      onClick: onClear,
      disabled: !member || historyCount === 0,
      tone: "bg-pass-coral hover:bg-pass-coral-hover",
    },
    {
      title: "로그아웃",
      description: "현재 기기에서 계정 연결 해제",
      label: "로그아웃",
      onClick: onLogout,
      disabled: !member,
      tone: "bg-pass-blue hover:bg-pass-blue/90",
    },
    {
      title: "회원 탈퇴",
      description: "회원 탈퇴 기능 준비 중",
      label: "탈퇴",
      onClick: onWithdraw,
      disabled: !member,
      tone: "bg-pass-slate hover:bg-pass-slate/90",
    },
  ];
  return (
    <>
      <div className="grid grid-cols-2 gap-5 mobile:grid-cols-1 mobile:gap-4">
        <section
          className="rounded-2xl border border-solid border-pass-line p-4"
          aria-labelledby="profile-support-title"
        >
          <h2
            id="profile-support-title"
            className="mt-0 mb-3 font-pass-label text-[10px] font-bold"
          >
            SUPPORT &amp; LEGAL
          </h2>
          <div className="grid gap-2.5">
            {supportItems.map((item) => (
              <button
                key={item.title}
                type="button"
                onClick={() => onSupport(item)}
                data-action={item.title}
                className="flex min-h-[55px] w-full items-center justify-between gap-3 rounded-2xl border border-solid border-pass-line bg-pass-panel px-3.5 text-left text-xs font-semibold text-pass-ink hover:bg-pass-pale"
              >
                {item.title}
                <span aria-hidden="true" className="text-lg font-normal">
                  →
                </span>
              </button>
            ))}
          </div>
        </section>
        <section
          className="rounded-2xl border border-solid border-pass-line p-4"
          aria-labelledby="profile-account-title"
        >
          <h2
            id="profile-account-title"
            className="mt-0 mb-3 font-pass-label text-[10px] font-bold"
          >
            ACCOUNT &amp; HISTORY
          </h2>
          <div className="grid gap-2.5">
            {actions.map((action) => (
              <div
                key={action.title}
                className="flex min-h-[55px] items-center justify-between gap-2 rounded-2xl border border-solid border-pass-line px-3.5 py-2"
              >
                <div className="min-w-0">
                  <h3 className="m-0 text-xs font-semibold">{action.title}</h3>
                  <p className="mt-0.5 mb-0 text-[10px]/[1.5] text-pass-muted">
                    {action.description}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={action.disabled || busy}
                  onClick={action.onClick}
                  data-action={action.title}
                  className={`min-h-[30px] min-w-[70px] shrink-0 rounded-full px-3 text-[11px] font-bold disabled:cursor-not-allowed mobile:min-h-11 ${member ? `border-0 text-white disabled:opacity-45 ${action.tone}` : "border border-solid border-pass-line bg-pass-panel text-pass-quiet"}`}
                >
                  {action.label}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
      <footer className="mt-6 flex items-center justify-between gap-4 border-0 border-t border-solid border-pass-line pt-11 text-[10px] text-pass-muted mobile:pt-6">
        <span>YAKGWA PROFILE</span>
        <span className="font-pass-label">© YAKGWA</span>
      </footer>
    </>
  );
}
