import { createTicketTearGeometry } from "./ticketTearGeometry";

type TicketTearElements = {
  paper: HTMLElement;
  slot: HTMLElement;
  stub: HTMLElement;
  perforation: HTMLElement;
  retainedEdge: HTMLElement;
};

type MotionState =
  | "idle"
  | "tearing"
  | "releasing"
  | "released"
  | "dismissing"
  | "detached"
  | "cancelled";

export type TicketTearMotion = {
  tear(): Promise<boolean>;
  dismiss(): Promise<boolean>;
  cancel(): void;
};

const separation = 12;
const releaseDistance = 4;
const upperExitDistance = 20;
const lowerExitDistance = 15;
const fadeDrift = 20;

function captureStyles(element: HTMLElement, properties: string[]) {
  const original = properties.map((property) => ({
    property,
    value: element.style.getPropertyValue(property),
    priority: element.style.getPropertyPriority(property),
  }));
  return () => {
    for (const { property, value, priority } of original) {
      if (value) element.style.setProperty(property, value, priority);
      else element.style.removeProperty(property);
    }
  };
}

/** 화면 흐름과 분리하여, 전달받은 종이 요소의 절취·퇴장만 담당한다. */
export function createTicketTearMotion({
  paper,
  slot,
  stub,
  perforation,
  retainedEdge,
}: TicketTearElements): TicketTearMotion {
  const ownerDocument = paper.ownerDocument;
  const view = ownerDocument.defaultView;
  const reducedMotion = view?.matchMedia?.("(prefers-reduced-motion: reduce)");
  const restoreStyles = [
    captureStyles(paper, ["transform", "opacity"]),
    captureStyles(retainedEdge, [
      "height",
      "clip-path",
      "transform",
      "opacity",
    ]),
    captureStyles(slot, ["min-height"]),
    captureStyles(stub, ["clip-path", "pointer-events"]),
    captureStyles(perforation, ["clip-path"]),
  ];
  const initial = {
    paperInert: paper.inert,
    stubInert: stub.inert,
    stubHidden: stub.hidden,
    perforationHidden: perforation.hidden,
  };
  let state: MotionState = "idle";
  let geometry: ReturnType<typeof createTicketTearGeometry> | null = null;
  let outlinedWidth = -1;
  let outlinedBaseline = -1;
  let piece: HTMLElement | null = null;
  let frame: number | null = null;
  const motions = new Set<Animation>();
  let peelAngle = 0;
  let generation = 0;
  let tearPromise: Promise<boolean> | null = null;
  let resolveTear: ((completed: boolean) => void) | null = null;
  let dismissPromise: Promise<boolean> | null = null;
  let resolveDismiss: ((completed: boolean) => void) | null = null;

  function shouldSkipMotion() {
    return (
      ownerDocument.hidden ||
      reducedMotion?.matches ||
      !view?.requestAnimationFrame ||
      !stub.animate
    );
  }

  function synchronizePaperEdges() {
    if (state !== "idle") return;
    const width = stub.clientWidth;
    const baseline = perforation.offsetTop + 0.5;
    if (width <= 0) return;
    if (outlinedWidth === width && outlinedBaseline === baseline) return;
    outlinedWidth = width;
    outlinedBaseline = baseline;
    geometry = createTicketTearGeometry(width, baseline);
    retainedEdge.style.height = geometry.retainedHeight;
    retainedEdge.style.clipPath = geometry.retainedClip;
    // 절취 전에는 자르지 않은 원본 종이가 공통 윤곽을 가린다.
    stub.style.removeProperty("clip-path");
  }

  function peelAt(progress: number) {
    if (!piece || !geometry) return;
    const width = Math.max(1, slot.clientWidth);
    const tip = progress * 100;
    piece.style.clipPath = geometry.lowerPaperClip(0, tip);
    // 움직이는 왼쪽 종이는 절취 진행점에서 고정된 오른쪽 종이와 맞닿는다.
    peelAngle = (Math.atan(separation / width) * 180) / Math.PI;
    piece.style.transform = `translateY(${separation * progress}px) skewY(${-peelAngle}deg)`;
    // 가로 1px, 세로 0.75px 겹침으로 두 종이 사이의 렌더링 틈을 가린다.
    const fixedStart = Math.max(0, tip - 100 / width);
    stub.style.clipPath = geometry.lowerPaperClip(fixedStart, 100, 0.75);
    const guideCut = Math.max(
      0,
      Math.min(
        perforation.clientWidth,
        progress * width - perforation.offsetLeft
      )
    );
    perforation.style.clipPath = `inset(0 0 0 ${guideCut.toFixed(3)}px)`;
  }

  function cancelMotion() {
    if (frame !== null) view?.cancelAnimationFrame(frame);
    frame = null;
    for (const animation of motions) {
      animation.onfinish = null;
      animation.cancel();
    }
    motions.clear();
  }

  function settleTear(completed: boolean) {
    const resolve = resolveTear;
    tearPromise = null;
    resolveTear = null;
    resolve?.(completed);
  }

  function settleDismiss(completed: boolean) {
    const resolve = resolveDismiss;
    dismissPromise = null;
    resolveDismiss = null;
    resolve?.(completed);
  }

  function releasedPose() {
    return `translateY(${separation + releaseDistance}px) skewY(${-peelAngle}deg)`;
  }

  function completeRelease() {
    if (!piece) return;
    piece.style.transform = releasedPose();
    cancelMotion();
    state = "released";
    settleTear(true);
  }

  function release() {
    if (!piece) return;
    state = "releasing";
    stub.hidden = true;
    stub.inert = true;
    perforation.hidden = true;
    if (shouldSkipMotion()) {
      completeRelease();
      return;
    }
    const run = generation;
    // 기울기를 유지한 채 오른쪽에도 간격이 생긴 뒤에만 퇴장을 시작한다.
    const animation = piece.animate(
      [
        { transform: piece.style.transform, opacity: 1 },
        { transform: releasedPose(), opacity: 1 },
      ],
      { duration: 80, easing: "cubic-bezier(.15,.4,.65,.65)", fill: "forwards" }
    );
    motions.add(animation);
    animation.onfinish = () => {
      if (run === generation) completeRelease();
    };
  }

  function tear() {
    if (tearPromise) return tearPromise;
    if (state === "released") return Promise.resolve(true);
    if (state !== "idle") return Promise.resolve(false);
    synchronizePaperEdges();
    const pending = new Promise<boolean>((resolve) => {
      resolveTear = resolve;
    });
    tearPromise = pending;
    const run = generation;
    // 좁은 화면에서 내용이 줄바꿈된 경우에도 푸터가 차지하던 공간을 유지한다.
    // 모바일 장면의 축소 배율이 절취 조각 높이에 두 번 적용되지 않게 한다.
    const heightOf = (element: HTMLElement) =>
      view && view.innerWidth <= 600
        ? view.getComputedStyle(element).height
        : `${element.getBoundingClientRect().height}px`;
    slot.style.minHeight = heightOf(slot);
    state = "tearing";
    piece = stub.cloneNode(true) as HTMLElement;
    piece.classList.add("pass-ticket-peeling-piece");
    piece.removeAttribute("id");
    piece
      .querySelectorAll("[id]")
      .forEach((node) => node.removeAttribute("id"));
    piece.setAttribute("aria-hidden", "true");
    piece.inert = true;
    Object.assign(piece.style, {
      boxSizing: "border-box",
      position: "absolute",
      inset: "0 0 auto",
      zIndex: "3",
      width: "100%",
      height: heightOf(stub),
      transformOrigin: "0 0",
      pointerEvents: "none",
      willChange: "transform, opacity",
    });
    slot.append(piece);
    stub.style.pointerEvents = "none";
    if (shouldSkipMotion() || !geometry) {
      peelAt(1);
      release();
      return pending;
    }
    peelAt(0);
    const started = view!.performance.now();
    function draw(now: number) {
      if (run !== generation) return;
      const elapsed = Math.min(1, (now - started) / 250);
      const latterHalf = Math.max(0, elapsed - 0.5);
      const accelerated = Math.min(1, elapsed + 0.5 * latterHalf * latterHalf);
      peelAt(accelerated * accelerated);
      if (accelerated < 1) frame = view!.requestAnimationFrame(draw);
      else {
        frame = null;
        release();
      }
    }
    frame = view!.requestAnimationFrame(draw);
    return pending;
  }

  function completeDismiss() {
    // WAAPI의 fill을 지우기 전에 최종 상태를 고정해 순간적인 되돌림을 막는다.
    for (const upperPart of [paper, retainedEdge]) {
      upperPart.style.transform = `translateY(${-(upperExitDistance + fadeDrift)}px)`;
      upperPart.style.opacity = "0";
    }
    cancelMotion();
    piece?.remove();
    piece = null;
    stub.hidden = true;
    stub.inert = true;
    stub.style.removeProperty("clip-path");
    perforation.hidden = true;
    state = "detached";
    settleDismiss(true);
  }

  function dismiss() {
    if (dismissPromise) return dismissPromise;
    if (state === "detached") return Promise.resolve(true);
    if (state !== "released" || !piece) return Promise.resolve(false);
    const pending = new Promise<boolean>((resolve) => {
      resolveDismiss = resolve;
    });
    dismissPromise = pending;
    const run = generation;
    state = "dismissing";
    paper.inert = true;
    if (shouldSkipMotion()) {
      completeDismiss();
      return pending;
    }
    const movementTiming: KeyframeAnimationOptions = {
      duration: 800,
      easing: "cubic-bezier(.25,.286,.55,1)",
      fill: "forwards",
    };
    const opacityTiming: KeyframeAnimationOptions = {
      duration: 800,
      easing: "cubic-bezier(.4,0,.6,1)",
      fill: "forwards",
    };
    const upperFrames = [
      { transform: "translateY(0)" },
      { transform: `translateY(${-(upperExitDistance + fadeDrift)}px)` },
    ];
    const lowerFrames = [
      { transform: piece.style.transform },
      {
        transform: `translateY(${separation + releaseDistance + lowerExitDistance + fadeDrift}px) skewY(${-peelAngle}deg)`,
      },
    ];
    const opacityFrames = [{ opacity: 1 }, { opacity: 0 }];
    // 원본처럼 종이가 벌어지며 800ms 동안 이동하고 사라진다.
    const exitAnimations = [
      paper.animate(upperFrames, movementTiming),
      paper.animate(opacityFrames, opacityTiming),
      retainedEdge.animate(upperFrames, movementTiming),
      retainedEdge.animate(opacityFrames, opacityTiming),
      piece.animate(lowerFrames, movementTiming),
      piece.animate(opacityFrames, opacityTiming),
    ];
    let remaining = exitAnimations.length;
    for (const animation of exitAnimations) {
      motions.add(animation);
      animation.onfinish = () => {
        if (run === generation && --remaining === 0) completeDismiss();
      };
    }
    return pending;
  }

  function completeSkippedMotion() {
    if (!shouldSkipMotion()) return;
    if (state === "tearing") {
      cancelMotion();
      peelAt(1);
      release();
    } else if (state === "releasing") completeRelease();
    else if (state === "dismissing") completeDismiss();
  }

  synchronizePaperEdges();
  const resizeObserver =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(synchronizePaperEdges);
  resizeObserver?.observe(slot);
  reducedMotion?.addEventListener("change", completeSkippedMotion);
  ownerDocument.addEventListener("visibilitychange", completeSkippedMotion);

  function cancel() {
    if (state === "cancelled") return;
    generation += 1;
    state = "cancelled";
    cancelMotion();
    resizeObserver?.disconnect();
    reducedMotion?.removeEventListener("change", completeSkippedMotion);
    ownerDocument.removeEventListener(
      "visibilitychange",
      completeSkippedMotion
    );
    piece?.remove();
    piece = null;
    for (const restore of restoreStyles) restore();
    paper.inert = initial.paperInert;
    stub.inert = initial.stubInert;
    stub.hidden = initial.stubHidden;
    perforation.hidden = initial.perforationHidden;
    // 화면 이동으로 취소되어도 호출자가 미완료 Promise를 기다리지 않게 한다.
    settleTear(false);
    settleDismiss(false);
  }

  return { tear, dismiss, cancel };
}
