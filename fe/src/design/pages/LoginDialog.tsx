import { textActionClassName } from "../components/controlStyles";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { useNavigate } from "react-router";
import DesignModal from "../components/DesignModal";
import DesignPattern from "../components/DesignPattern";
import { useDemo } from "../model/useDemo";
import { formInput } from "./pageStyles";

function LoginDialog({
  onClose,
  returnTo = "/lookup",
  preserveTrip = false,
}: {
  onClose: () => void;
  returnTo?: string;
  preserveTrip?: boolean;
}) {
  const [email, setEmail] = useState("traveler@yakgwa.kr");
  const [password, setPassword] = useState("yakgwa-demo");
  const [feedback, setFeedback] = useState("");
  const { login, resetTrip, notify } = useDemo();
  const navigate = useNavigate();
  const submitted = useRef(false);

  function showNotice(message: string) {
    setFeedback(message);
    notify(message);
  }

  function submit(event: FormEvent<HTMLFormElement>, close: () => void) {
    event.preventDefault();
    // 화면 시연만 수행하며 입력한 자격 증명은 저장하거나 전송하지 않는다.
    submitted.current = true;
    close();
  }

  return (
    <DesignModal
      title="약과 로그인"
      appearance="login"
      description="조회한 보딩패스 기록을 계정에 안전하게 저장할 수 있어요."
      onClose={() => {
        onClose();
        if (submitted.current) {
          login();
          if (!preserveTrip) resetTrip();
          navigate(returnTo);
        }
      }}
    >
      {(close) => (
        <>
          <form
            onSubmit={(event) => submit(event, close)}
            className="grid gap-5 px-9 pt-7 pb-7 mobile:px-5"
          >
            <label className="grid gap-2 text-sm font-bold text-pass-navy">
              이메일 주소
              <input
                className={formInput + " font-normal"}
                type="email"
                autoComplete="off"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </label>
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <label
                  htmlFor="demo-password"
                  className="text-sm font-bold text-pass-navy"
                >
                  비밀번호
                </label>
                <button
                  type="button"
                  className={
                    textActionClassName +
                    " border-0 bg-transparent p-0 text-xs font-semibold text-pass-blue"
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
                autoComplete="off"
                className={formInput + " font-normal"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </div>
            <button
              type="submit"
              className="relative isolate mt-1 flex min-h-14 w-full items-center justify-center overflow-hidden rounded-full border-0 bg-pass-navy px-5 py-3 text-base font-semibold text-white transition-colors hover:bg-pass-midnight"
              data-action="로그인"
            >
              <DesignPattern tone="navy" />
              로그인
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
            <span className="text-pass-muted">아직 계정이 없으신가요?</span>
            <button
              type="button"
              className={
                textActionClassName +
                " border-0 bg-transparent p-0 font-semibold text-pass-coral"
              }
              data-action="계정 만들기"
              onClick={() =>
                showNotice("계정 만들기를 선택했어요. 화면 준비 중입니다.")
              }
            >
              계정 만들기 <span aria-hidden="true">→</span>
            </button>
          </div>
        </>
      )}
    </DesignModal>
  );
}

export default LoginDialog;
