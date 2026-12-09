import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { useNavigate } from "react-router";
import DesignModal from "../components/DesignModal";
import { useDemo } from "../model/useDemo";
import { darkButton, formInput } from "./pageStyles";

function LoginDialog({ onClose }: { onClose: () => void }) {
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
      onClose={() => {
        onClose();
        if (submitted.current) {
          login();
          resetTrip();
          navigate("/lookup");
        }
      }}
    >
      {(close) => (
        <>
          <form
            onSubmit={(event) => submit(event, close)}
            className="grid gap-5"
          >
            <label className="grid gap-2 text-sm font-bold text-pass-navy">
              이메일 주소
              <input
                className={formInput}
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
                  className="border-0 bg-transparent p-0 text-xs font-semibold text-pass-blue hover:underline"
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
                className={formInput}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </div>
            <button
              type="submit"
              className={darkButton + " mt-1 min-h-[54px] w-full"}
              data-action="로그인"
            >
              로그인하고 조회 시작하기
            </button>
          </form>
          <div className="mt-7 flex items-center justify-between gap-3 border-0 border-t-2 border-dashed border-pass-line pt-5 text-sm mobile:flex-wrap">
            <span className="text-pass-muted">아직 계정이 없으신가요?</span>
            <button
              type="button"
              className="border-0 bg-transparent p-0 font-semibold text-pass-coral hover:underline"
              data-action="계정 만들기"
              onClick={() =>
                showNotice("계정 만들기를 선택했어요. 화면 준비 중입니다.")
              }
            >
              계정 만들기 <span aria-hidden="true">→</span>
            </button>
          </div>
          {feedback && (
            <p
              role="status"
              className="mb-0 mt-4 rounded-xl bg-pass-bg px-4 py-3 text-xs/[1.7] text-pass-muted"
            >
              {feedback}
            </p>
          )}
        </>
      )}
    </DesignModal>
  );
}

export default LoginDialog;
