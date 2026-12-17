import { useState } from "react";
import { darkButton, formInput } from "../pages/pageStyles";

export default function InquiryForm() {
  const [category, setCategory] = useState("일반 문의");
  const [message, setMessage] = useState("");
  const [unavailable, setUnavailable] = useState(false);

  return (
    <div className="grid gap-5 text-sm text-pass-ink">
      <fieldset className="m-0 grid min-w-0 grid-cols-2 gap-2 border-0 p-0">
        <legend className="mb-2 p-0 font-semibold">문의 유형</legend>
        {["일반 문의", "오류 제보"].map((kind) => (
          <label
            key={kind}
            className={
              "flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-solid font-semibold " +
              (kind === category
                ? "border-pass-blue bg-pass-bg"
                : "border-pass-line")
            }
          >
            <input
              className="m-0 accent-pass-link"
              type="radio"
              name="category"
              checked={kind === category}
              onChange={() => {
                setCategory(kind);
                setUnavailable(false);
              }}
            />
            {kind}
          </label>
        ))}
      </fieldset>
      <div className="grid gap-2">
        <div className="flex items-center justify-between">
          <label htmlFor="support-message" className="font-semibold">
            문의 내용
          </label>
          <span className="text-xs text-pass-muted">{message.length}/1000</span>
        </div>
        <textarea
          id="support-message"
          className={formInput + " resize-y leading-relaxed"}
          rows={5}
          value={message}
          maxLength={1000}
          placeholder={
            category === "오류 제보"
              ? "어느 화면에서 어떤 동작을 했을 때 문제가 발생했나요?"
              : "궁금한 내용을 작성해 주세요."
          }
          onChange={(event) => {
            setMessage(event.target.value);
            setUnavailable(false);
          }}
        />
      </div>
      <button
        type="button"
        className={darkButton}
        disabled={!message.trim()}
        onClick={() => setUnavailable(true)}
      >
        보내기
      </button>
      {unavailable && (
        <p role="alert" className="m-0 text-center text-danger">
          현재 문의를 접수할 수 없어요. 작성한 내용은 전송되지 않았어요.
        </p>
      )}
    </div>
  );
}
