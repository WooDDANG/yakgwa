import { createTicketTearMotion } from "./ticketTearMotion";

export type LookupScenePhase =
  | "idle"
  | "collecting"
  | "ready"
  | "tearing"
  | "released"
  | "exiting"
  | "envelope";

const sceneEasing = "cubic-bezier(.22,.72,.2,1)";
const collapseEasing = "cubic-bezier(.4,0,.6,1)";
const envelopeEasing = "cubic-bezier(.25,.3,.55,1)";

/** 목록 수집부터 봉투 등장까지의 장면만 제어하며 진행률은 호출자가 관리한다. */
export function createLookupSceneMotion(
  root: HTMLElement,
  onPhase: (phase: LookupScenePhase) => void
): { start(previousTop?: number): Promise<boolean>; cancel(): void } {
  function required(selector: string) {
    const element = root.querySelector<HTMLElement>(selector);
    if (!element)
      throw new Error(`조회 장면에 필요한 요소가 없습니다: ${selector}`);
    return element;
  }

  const heading = required(".pass-lookup-heading");
  const title = required(".pass-lookup-heading h2");
  const stage = required(".pass-lookup-stage");
  const ticket = required(".pass-ticket");
  const list = required(".pass-lookup-fields");
  const envelope = required(".pass-lookup-envelope");
  const progress = required(".pass-lookup-progress");
  const document = root.ownerDocument;
  const view = document.defaultView;
  if (!view) throw new Error("조회 장면을 실행할 브라우저 창이 없습니다.");
  const browser = view;
  const reducedMotion = browser.matchMedia?.(
    "(prefers-reduced-motion: reduce)"
  );
  const tearMotion = createTicketTearMotion({
    paper: required(".pass-ticket-paper"),
    slot: required(".pass-ticket-stub-slot"),
    stub: required(".pass-ticket-stub"),
    perforation: required(".pass-ticket-perforation"),
    retainedEdge: required(".pass-ticket-retained-edge"),
  });
  const animations = new Set<Animation>();
  const pendingAnimations = new Set<(completed: boolean) => void>();
  const pendingPauses = new Map<number, (completed: boolean) => void>();
  const originalAttributes = new Map<HTMLElement, Map<string, string | null>>();
  let started = false;
  let cancelled = false;
  let compactStageHeight = 540;

  function remember(element: HTMLElement, attribute: string) {
    let attributes = originalAttributes.get(element);
    if (!attributes) {
      attributes = new Map();
      originalAttributes.set(element, attributes);
    }
    if (!attributes.has(attribute)) {
      attributes.set(attribute, element.getAttribute(attribute));
    }
  }

  function setHidden(element: HTMLElement, hidden: boolean) {
    remember(element, "hidden");
    remember(element, "aria-hidden");
    element.hidden = hidden;
    if (hidden) element.setAttribute("aria-hidden", "true");
    else element.removeAttribute("aria-hidden");
  }

  function setPhase(phase: LookupScenePhase) {
    if (cancelled) return;
    remember(root, "data-lookup-state");
    root.dataset.lookupState = phase;
    onPhase(phase);
  }

  function applyFinalFrame(element: HTMLElement, frames: Keyframe[]) {
    const frame = frames.at(-1);
    if (!frame) return;
    remember(element, "style");
    for (const property of ["height", "opacity", "transform"] as const) {
      const value = frame[property];
      if (value != null) element.style[property] = String(value);
    }
  }

  function animate(
    element: HTMLElement,
    frames: Keyframe[],
    duration: number,
    delay = 0,
    easing = sceneEasing
  ): Promise<boolean> {
    if (cancelled) return Promise.resolve(false);
    // WAAPI가 없는 환경에서도 접힌 높이와 최종 표시 상태를 보존한다.
    if (!element.animate) {
      applyFinalFrame(element, frames);
      return Promise.resolve(true);
    }
    const immediate = reducedMotion?.matches || document.hidden;
    const animation = element.animate(frames, {
      duration: immediate ? 0 : duration,
      delay: immediate ? 0 : delay,
      easing,
      fill: "both",
    });
    animations.add(animation);
    return new Promise((resolve) => {
      const finish = (completed: boolean) => {
        pendingAnimations.delete(finish);
        resolve(completed && !cancelled);
      };
      pendingAnimations.add(finish);
      void animation.finished.then(
        () => finish(true),
        () => finish(false)
      );
    });
  }

  function pause(milliseconds: number): Promise<boolean> {
    if (cancelled) return Promise.resolve(false);
    return new Promise((resolve) => {
      const timer = browser.setTimeout(() => {
        pendingPauses.delete(timer);
        resolve(!cancelled);
      }, milliseconds);
      pendingPauses.set(timer, resolve);
    });
  }

  function collectLists() {
    const bounds = list.getBoundingClientRect();
    remember(list, "style");
    list.style.height = `${bounds.height}px`;
    list.style.overflow = "hidden";
    const items = [
      ...root.querySelectorAll<HTMLElement>(".pass-lookup-item"),
    ].filter((item) => {
      const style = browser.getComputedStyle(item);
      return (
        !item.closest("[hidden]") &&
        item.getAttribute("aria-hidden") !== "true" &&
        style.display !== "none" &&
        style.visibility !== "hidden"
      );
    });
    return Promise.all(
      items.map((item, index) => {
        const box = item.getBoundingClientRect();
        const x = bounds.left + bounds.width / 2 - box.left - box.width / 2;
        // 축소가 끝난 목록의 40px 높이 중심으로 항목을 모은다.
        const y = bounds.top + 20 - box.top - box.height / 2;
        return animate(
          item,
          [
            { opacity: 1, transform: "translate(0, 0) scale(1)" },
            { opacity: 0, transform: `translate(${x}px, ${y}px) scale(.86)` },
          ],
          800,
          index * 40,
          collapseEasing
        );
      })
    ).then((results) => results.every(Boolean));
  }

  async function showEnvelope(): Promise<boolean> {
    if (cancelled) return false;
    setHidden(ticket, true);
    setHidden(envelope, false);
    remember(envelope, "data-visible");
    envelope.dataset.visible = "true";
    setPhase("envelope");
    const envelopeStageHeight = compactStageHeight;
    const completed = await Promise.all([
      animate(
        envelope,
        [
          { opacity: 0, transform: "translateY(24px)" },
          { opacity: 1, transform: "translateY(0)" },
        ],
        500,
        0,
        envelopeEasing
      ),
      animate(
        stage,
        [
          {
            height:
              browser.innerWidth <= 600
                ? browser.getComputedStyle(stage).height
                : `${stage.getBoundingClientRect().height}px`,
          },
          { height: `${envelopeStageHeight}px` },
        ],
        500,
        0,
        envelopeEasing
      ),
    ]);
    return !cancelled && completed.every(Boolean);
  }

  async function start(previousTop?: number): Promise<boolean> {
    if (started || cancelled) return false;
    started = true;
    const initialStageHeight = stage.getBoundingClientRect().height;
    remember(stage, "style");
    stage.style.height = `${initialStageHeight}px`;
    remember(ticket, "inert");
    remember(ticket, "aria-hidden");
    ticket.inert = true;
    ticket.setAttribute("aria-hidden", "true");
    setPhase("collecting");

    const collecting = collectLists();
    setHidden(heading, false);
    setHidden(progress, false);
    if (browser.innerWidth > 600) {
      browser.scrollTo({
        top: 0,
        behavior: reducedMotion?.matches ? "instant" : "smooth",
      });
    }
    title.focus({ preventScroll: true });
    const mobile = browser.innerWidth <= 600;
    const headingHeight = mobile ? 100 : 110;
    const headingEntry = animate(
      heading,
      [
        { height: "0px", opacity: 0 },
        { height: `${headingHeight}px`, opacity: 1 },
      ],
      mobile ? 300 : 650,
      mobile ? 720 : 180
    );
    void animate(
      progress,
      [
        {
          opacity: 0,
          transform:
            browser.innerWidth <= 600 ? "translateY(8px)" : "translateY(24px)",
        },
        { opacity: 1, transform: "translateY(0)" },
      ],
      900,
      mobile ? 650 : 240
    );

    const compactTicketHeight =
      ticket.getBoundingClientRect().height -
      list.getBoundingClientRect().height +
      40;
    // 티켓 분리와 봉투 표시가 끝나도 진행률의 세로 위치를 유지한다.
    compactStageHeight = Math.max(
      browser.innerWidth <= 600 ? 480 : 540,
      compactTicketHeight + 64
    );
    // 고정 화면으로 전환하기 전의 위치에서 시작해 목록과 함께 접는다.
    const offset =
      mobile && previousTop !== undefined
        ? previousTop - stage.getBoundingClientRect().top
        : 0;
    const collected = await Promise.all([
      collecting,
      headingEntry,
      animate(
        list,
        [{ height: list.style.height }, { height: "40px" }],
        mobile ? 900 : 650,
        mobile ? 0 : 180,
        collapseEasing
      ),
      animate(
        stage,
        [
          {
            height: `${initialStageHeight}px`,
            ...(mobile && { transform: `translateY(${offset}px)` }),
          },
          {
            height: `${compactStageHeight}px`,
            ...(mobile && { transform: "translateY(0)" }),
          },
        ],
        mobile ? 900 : 650,
        mobile ? 0 : 180,
        collapseEasing
      ),
    ]);
    if (cancelled || !collected.every(Boolean)) return false;
    setPhase("ready");
    if (!(await pause(100)) || cancelled) return false;
    setPhase("tearing");
    if (!(await tearMotion.tear()) || cancelled) return false;
    setPhase("released");
    if (!(await pause(200)) || cancelled) return false;
    setPhase("exiting");
    if (!(await tearMotion.dismiss()) || cancelled) return false;
    return showEnvelope();
  }

  function finishUnseenMotion() {
    if (!cancelled && (reducedMotion?.matches || document.hidden)) {
      for (const animation of animations) {
        if (animation.playState === "running") animation.finish();
      }
    }
  }

  reducedMotion?.addEventListener("change", finishUnseenMotion);
  document.addEventListener("visibilitychange", finishUnseenMotion);

  return {
    start,
    cancel() {
      if (cancelled) return;
      cancelled = true;
      reducedMotion?.removeEventListener("change", finishUnseenMotion);
      document.removeEventListener("visibilitychange", finishUnseenMotion);
      pendingPauses.forEach((resolve, timer) => {
        browser.clearTimeout(timer);
        resolve(false);
      });
      pendingPauses.clear();
      pendingAnimations.forEach((resolve) => resolve(false));
      pendingAnimations.clear();
      animations.forEach((animation) => animation.cancel());
      animations.clear();
      tearMotion.cancel();
      // React의 재렌더·unmount 이후 늦은 완료 콜백이 화면 상태를 바꾸지 않는다.
      originalAttributes.forEach((attributes, element) => {
        attributes.forEach((value, name) => {
          if (value === null) element.removeAttribute(name);
          else element.setAttribute(name, value);
        });
      });
      originalAttributes.clear();
    },
  };
}
