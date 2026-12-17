import { textActionClassName } from "../components/controlStyles";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import DesignModal from "../components/DesignModal";
import DesignPattern from "../components/DesignPattern";
import { useDemo } from "../model/useDemo";
import { formInput } from "./pageStyles";

function LoginDialog({
  onClose,
  onAuthenticated,
  exiting = false,
  returnTo = "/lookup",
  preserveTrip = false,
}: {
  onClose: () => void;
  onAuthenticated?: () => boolean;
  exiting?: boolean;
  returnTo?: string;
  preserveTrip?: boolean;
}) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const { signIn, signUp, resetTrip, notify } = useDemo();
  const navigate = useNavigate();
  const location = useLocation();
  const submitted = useRef(false);

  function showNotice(message: string) {
    setFeedback(message);
    notify(message);
  }

  async function submit(event: FormEvent<HTMLFormElement>, close: () => void) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFeedback("");
    const failure =
      mode === "login"
        ? await signIn(email, password)
        : await signUp(name.trim(), email, password);
    setBusy(false);
    if (failure) {
      setFeedback(failure);
      return;
    }
    submitted.current = true;
    if (onAuthenticated) {
      if (!preserveTrip) resetTrip();
      if (onAuthenticated()) return;
    }
    close();
  }

  return (
    <DesignModal
      title="약과 로그인"
      appearance="login"
      description="조회한 보딩패스 기록을 계정에 안전하게 저장할 수 있어요."
      dialogClassName={exiting ? "landing-login-rise pointer-events-none" : ""}
      nonBlocking={exiting}
      onClose={() => {
        onClose();
        if (submitted.current && !onAuthenticated) {
          if (!preserveTrip) resetTrip();
          if (returnTo !== location.pathname + location.search + location.hash)
            navigate(returnTo);
        }
      }}
    >
      {(close) => (
        <>
          <form
            onSubmit={(event) => void submit(event, close)}
            className="grid gap-5 px-9 pt-7 pb-7 mobile:px-5"
          >
            {mode === "signup" && (
              <label className="grid gap-2 text-sm font-bold text-pass-ink">
                이름
                <input
                  className={formInput + " font-normal"}
                  type="text"
                  autoComplete="name"
                  maxLength={64}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                />
              </label>
            )}
            <label className="grid gap-2 text-sm font-bold text-pass-ink">
              이메일 주소
              <input
                className={formInput + " font-normal"}
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </label>
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <label
                  htmlFor="demo-password"
                  className="text-sm font-bold text-pass-ink"
                >
                  비밀번호
                </label>
                <button
                  type="button"
                  className={
                    textActionClassName +
                    " border-0 bg-transparent p-0 text-xs font-semibold text-pass-info"
                  }
                  data-action="비밀번호 찾기"
                  onClick={() =>
                    showNotice(
                      "비밀번호 찾기를 선택했어요. 화면 준비 중입니다."
                    )
                  }
                >
                  비밀번호 찾기
                </button>
              </div>
              <input
                id="demo-password"
                type="password"
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                minLength={mode === "signup" ? 8 : undefined}
                className={formInput + " font-normal"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </div>
            <button
              type="submit"
              className="relative isolate mt-1 flex min-h-14 w-full items-center justify-center overflow-hidden rounded-full border-0 bg-pass-action px-5 py-3 text-base font-semibold text-white transition-colors hover:bg-pass-midnight disabled:opacity-60"
              data-action={mode === "login" ? "로그인" : "가입하기"}
              disabled={busy}
            >
              <DesignPattern tone="navy" />
              {mode === "login" ? "로그인" : "가입하기"}
            </button>
          </form>
          {feedback && (
            <p
              role="status"
              className="mx-9 mt-0 mb-5 rounded-xl bg-pass-bg px-4 py-3 text-xs/[1.7] text-pass-muted mobile:mx-5"
            >
              {feedback}
            </p>
          )}
          <div className="relative box-border flex h-[60px] items-center justify-between gap-3 border-0 border-t-2 border-dashed border-pass-line px-9 text-sm mobile:px-5 compact:text-xs">
            <span className="text-pass-muted">
              {mode === "login"
                ? "아직 계정이 없으신가요?"
                : "이미 계정이 있나요?"}
            </span>
            <button
              type="button"
              className={
                textActionClassName +
                " border-0 bg-transparent p-0 font-semibold text-pass-alert"
              }
              disabled={busy}
              data-action={mode === "login" ? "계정 만들기" : "로그인으로"}
              onClick={() => {
                setMode(mode === "login" ? "signup" : "login");
                setFeedback("");
              }}
            >
              {mode === "login" ? "계정 만들기" : "로그인으로"}{" "}
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </>
      )}
    </DesignModal>
  );
}

export default LoginDialog;
