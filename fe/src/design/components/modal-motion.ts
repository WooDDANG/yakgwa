type MotionState = "closed" | "opening" | "open" | "closing";

function durationInMilliseconds(cssTime: string) {
  const value = cssTime.trim();
  const amount = Number.parseFloat(value);
  if (!Number.isFinite(amount) || amount < 0) return 300;
  // CSS 최적화는 300ms를 .3s로 바꾸므로 Web Animations의 ms 단위로 환산한다.
  return value.endsWith("ms") ? amount : amount * 1000;
}

/** native dialog의 초점·모달 동작은 유지하고 시각 전환만 제어한다. */
export function createModalMotion(
  dialog: HTMLDialogElement,
  onClosed: () => void
) {
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let state: MotionState = "closed";
  let animation: Animation | null = null;
  let revision = 0;

  function setState(next: MotionState) {
    state = next;
    dialog.dataset.motion = next;
  }

  function transition(opening: boolean) {
    if (
      opening
        ? state === "open" || state === "opening"
        : state === "closed" || state === "closing"
    )
      return;

    // 열리는 도중 닫아도 현재 프레임부터 이어서 움직인다.
    const currentStyle = dialog.open ? getComputedStyle(dialog) : null;
    const currentFrame = currentStyle
      ? { opacity: currentStyle.opacity, transform: currentStyle.transform }
      : null;
    const token = ++revision;
    animation?.cancel();
    animation = null;
    if (opening && !dialog.open) dialog.showModal();
    setState(opening ? "opening" : "closing");

    function finish() {
      if (token !== revision) return;
      if (!opening && dialog.open) dialog.close();
      animation?.cancel();
      animation = null;
      setState(opening ? "open" : "closed");
      if (!opening) onClosed();
    }

    // 애니메이션 API가 없는 환경도 native dialog로 같은 동작을 제공한다.
    if (reducedMotion?.matches || document.hidden || !dialog.animate) {
      finish();
      return;
    }

    const style = getComputedStyle(dialog);
    const direction = opening ? "enter" : "exit";
    const travel =
      style.getPropertyValue("--pass-modal-travel").trim() || "48px";
    const duration = durationInMilliseconds(
      style.getPropertyValue(`--pass-modal-${direction}-duration`)
    );
    const hiddenFrame = {
      opacity: 0,
      transform: `translateY(${travel})`,
    };
    const visibleFrame = { opacity: 1, transform: "translateY(0px)" };
    animation = dialog.animate(
      [currentFrame ?? hiddenFrame, opening ? visibleFrame : hiddenFrame],
      {
        duration,
        easing: opening
          ? "cubic-bezier(.2,.65,.3,1)"
          : "cubic-bezier(.4,0,1,1)",
        fill: "both",
      }
    );
    void animation.finished.then(finish, () => {
      // 새 전환이나 화면 이동으로 취소된 애니메이션은 닫기를 완료하지 않는다.
    });
  }

  function finishUnseenMotion() {
    if (reducedMotion?.matches || document.hidden) animation?.finish();
  }

  reducedMotion?.addEventListener("change", finishUnseenMotion);
  document.addEventListener("visibilitychange", finishUnseenMotion);

  return {
    open: () => transition(true),
    close: () => transition(false),
    dispose() {
      revision += 1;
      animation?.cancel();
      animation = null;
      reducedMotion?.removeEventListener("change", finishUnseenMotion);
      document.removeEventListener("visibilitychange", finishUnseenMotion);
    },
  };
}
