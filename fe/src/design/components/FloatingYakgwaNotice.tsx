import { useEffect, useId, useState } from "react";
import { getJson } from "../../api/client";
import type { CoverageArea } from "../../features/assessment/types";
import type { AssessmentMetadata } from "../model/types";
import { useDemo } from "../model/useDemo";
import EvidenceSources from "../results/EvidenceSources";
import {
  resultEvidenceOf,
  type ResultEvidence,
} from "../results/resultDetails";
import DesignModal from "./DesignModal";
import "./floating-yakgwa.css";

type PolicyReferenceSource = {
  id: string;
  authority: string;
  url: string;
  checkedOn: string;
};

const sourceDetailTitles: Record<string, string> = {
  "jp-customs-act": "관세법",
  "jp-designated-substances-ordinance": "지정약물 성령",
  "jp-narcotics-act": "마약 및 향정신약 단속법",
  "jp-narcotics-act-rules": "마약 및 향정신약 단속법 시행규칙",
  "jp-narcotics-designation-order": "마약·향정신약 등 지정령",
  "jp-pmd-act": "의약품·의료기기 등 법(약기법)",
  "jp-pmd-act-rules": "의약품·의료기기 등 법 시행규칙",
  "jp-stimulants-act": "각성제 단속법",
  "jp-stimulant-raw-materials-order": "각성제 원료 지정령",
  "jp-customs-answer-9005-en": "세관 안내 9005 (영문)",
  "jp-customs-answer-9005-ja": "세관 안내 9005 (일문)",
  "jp-customs-faq-1805": "의약품·화장품 반입 FAQ 1805",
  "jp-customs-faq-1806": "의약품·화장품 반입 FAQ 1806",
  "jp-customs-passenger-clearance": "입국 여행자 통관 안내",
  "jp-customs-prohibited-items": "수출입 금지·규제 품목 안내",
  "jp-impconf-about": "수입확인증(약감증명) 온라인 신청 안내",
  "mhlw-personal-import": "개인 휴대 의약품 반입 안내 (영문)",
  "mhlw-personal-import-ja": "개인 휴대 의약품 반입 안내 (일문)",
  "mhlw-personal-import-faq": "의약품 개인수입 Q&A",
  "mhlw-import-qa": "의약품 등 수입 절차 Q&A",
  "kantoshinetsu-psychotropics-total": "향정신성의약품 휴대 반입 기준 안내",
  "ncd-application": "통제 의약품 휴대 반입 신청 안내 (영문)",
  "ncd-application-ja": "통제 의약품 휴대 반입 신청 안내 (일문)",
  "ncd-controlled-list": "규제 물질 목록",
  "ncd-psychotropics-list": "향정신성의약품 휴대 반입 상한 목록",
  "incb-jpn-2014": "일본 여행자 통제 의약품 안내 (2014)",
  "incb-travellers": "국제 여행자 통제 의약품 규정 안내",
  "incb-yellow-list-65": "마약류 목록 (Yellow List 65판)",
  "un-travellers-guidelines-2003": "국제 여행자 통제 의약품 지침 (2003)",
  "wco-rkc-annex-j": "개정 교토협약 특별부속서 J (여행자)",
};

function formatSourceTitle(source: PolicyReferenceSource) {
  const detail = sourceDetailTitles[source.id];
  return detail ? `${source.authority} · ${detail}` : source.authority;
}

const LAST_METADATA_KEY = "yakgwa.lastAssessmentMetadata";
const PANEL_CLOSE_MS = 240;
const CK_POP_OUT_MS = 470;

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const areaNames: Record<CoverageArea["area"], string> = {
  CUSTOMS: "세관",
  PHARMACEUTICAL: "의약품",
  CONTROLLED_SUBSTANCE: "통제 성분",
};

const statusLabels: Record<CoverageArea["status"], string> = {
  REVIEWED: "검토함",
  PARTIAL: "일부 검토",
  UNSUPPORTED: "검토 안 함",
  STALE: "최신 아님",
};

function readMemberAck(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeMemberAck(key: string) {
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    // 저장소 접근이 제한된 환경에서는 무시한다.
  }
}

function readCachedMetadata(): AssessmentMetadata | undefined {
  try {
    const raw = window.localStorage.getItem(LAST_METADATA_KEY);
    if (!raw) return undefined;
    return JSON.parse(raw) as AssessmentMetadata;
  } catch {
    return undefined;
  }
}

function writeCachedMetadata(metadata: AssessmentMetadata) {
  try {
    window.localStorage.setItem(LAST_METADATA_KEY, JSON.stringify(metadata));
  } catch {
    // 저장소 접근이 제한된 환경에서는 무시한다.
  }
}

type Props = {
  hidden?: boolean;
  isLanding?: boolean;
};

export default function FloatingYakgwaNotice({
  hidden = false,
  isLanding = false,
}: Props) {
  const { result, histories, session, profileEmail } = useDemo();
  const [open, setOpen] = useState(false);
  const [panelMounted, setPanelMounted] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [dbSources, setDbSources] = useState<ResultEvidence[] | null>(null);
  const [sourcesFailed, setSourcesFailed] = useState(false);
  const [guestAcknowledged, setGuestAcknowledged] = useState(false);
  const [memberAckVersion, setMemberAckVersion] = useState(0);
  const [ckPopping, setCkPopping] = useState(false);
  const [wasMemberAck, setWasMemberAck] = useState(false);
  const [prevHidden, setPrevHidden] = useState(hidden);
  const [prevIsLanding, setPrevIsLanding] = useState(isLanding);
  const [prevSession, setPrevSession] = useState(session);
  const panelId = useId();
  const liveMetadata =
    result?.metadata ?? histories.find((item) => item.metadata)?.metadata;
  const metadata = liveMetadata ?? readCachedMetadata();
  const visibleOpen = open && !hidden;
  const scope = metadata?.scope;
  const coverage = metadata?.coverage;
  const referenceSources = metadata?.referenceSources ?? [];
  const isMember = session === "member";
  const memberKey = isMember
    ? `yakgwa.noticeAcknowledged:${profileEmail.trim().toLowerCase() || "member"}`
    : null;
  const acknowledged = isMember
    ? memberAckVersion >= 0 && memberKey
      ? readMemberAck(memberKey)
      : false
    : guestAcknowledged;

  if (prevHidden !== hidden) {
    setPrevHidden(hidden);
    if (hidden) {
      setOpen(false);
      setPanelMounted(false);
      setSourcesOpen(false);
      setCkPopping(false);
    }
  }
  if (prevIsLanding !== isLanding) {
    setPrevIsLanding(isLanding);
    if (isLanding) {
      setGuestAcknowledged(false);
      setWasMemberAck(false);
    }
  }
  if (prevSession !== session) {
    setPrevSession(session);
    if (prevSession === "member" && session !== "member" && !isLanding) {
      const prevKey = `yakgwa.noticeAcknowledged:${profileEmail.trim().toLowerCase() || "member"}`;
      if (readMemberAck(prevKey)) setWasMemberAck(true);
    } else if (session === "member") {
      setWasMemberAck(false);
    }
  }

  const effectiveAcknowledged =
    acknowledged || (!isMember && !isLanding && wasMemberAck);

  const sourcesLoading = sourcesOpen && dbSources === null && !sourcesFailed;

  useEffect(() => {
    if (!sourcesOpen || hidden || dbSources !== null || sourcesFailed) return;
    let active = true;
    const controller = new AbortController();
    getJson<{ sources: PolicyReferenceSource[] }>("/sources", controller.signal)
      .then((response) => {
        if (!active) return;
        setDbSources(
          response.sources.map((source) => ({
            title: formatSourceTitle(source),
            url: source.url,
            checkedOn: source.checkedOn,
          }))
        );
      })
      .catch(() => {
        if (!active || controller.signal.aborted) return;
        setSourcesFailed(true);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [dbSources, hidden, sourcesFailed, sourcesOpen]);

  useEffect(() => {
    if (!liveMetadata) return;
    writeCachedMetadata(liveMetadata);
  }, [liveMetadata]);

  useEffect(() => {
    if (visibleOpen || !panelMounted) return;
    const delay = prefersReducedMotion() ? 0 : PANEL_CLOSE_MS;
    const timer = window.setTimeout(() => setPanelMounted(false), delay);
    return () => window.clearTimeout(timer);
  }, [panelMounted, visibleOpen]);

  useEffect(() => {
    if (!ckPopping) return;
    const delay = prefersReducedMotion() ? 0 : CK_POP_OUT_MS;
    const timer = window.setTimeout(() => setCkPopping(false), delay);
    return () => window.clearTimeout(timer);
  }, [ckPopping]);

  function handleToggle() {
    if (open) {
      setOpen(false);
      setSourcesOpen(false);
    } else {
      setPanelMounted(true);
      setOpen(true);
    }
  }

  function handleAcknowledge() {
    setOpen(false);
    setSourcesOpen(false);
    if (!effectiveAcknowledged && !prefersReducedMotion()) {
      setCkPopping(true);
    }
    if (isMember && memberKey) {
      writeMemberAck(memberKey);
      setMemberAckVersion((value) => value + 1);
    } else {
      setGuestAcknowledged(true);
    }
  }

  return (
    <>
      <div
        aria-hidden={hidden || undefined}
        inert={hidden || undefined}
        className={`pointer-events-none fixed bottom-10 left-[min(calc(50%+480px),calc(100vw-100px))] z-30 mobile:bottom-6 ${hidden ? "invisible" : ""}`}
      >
        <div className="relative">
          {panelMounted && !hidden && (
            <aside
              id={panelId}
              aria-label="주의 사항 안내"
              data-state={visibleOpen ? "open" : "closing"}
              className={`yakgwa-bubble-panel absolute right-[calc(100%+72px)] bottom-0 w-[816px] rounded-2xl border-2 border-solid border-pass-coral bg-pass-panel text-pass-ink drop-shadow-[0_10px_24px_rgba(19,35,58,0.14)] max-[1160px]:right-[calc(100%+24px)] max-[1160px]:w-[min(816px,calc(100vw-140px))] ${visibleOpen ? "pointer-events-auto" : "pointer-events-none"}`}
            >
              <div className="grid max-h-[min(70dvh,540px)] gap-3 overflow-y-auto p-4 text-xs/[1.8] text-pass-muted mobile:max-h-[min(36dvh,270px)] mobile:overflow-x-hidden mobile:break-words mobile:[overflow-wrap:anywhere]">
                <h2 className="m-0 text-sm font-bold text-pass-coral">
                  주의 사항 안내
                </h2>
                <section className="grid min-w-0 gap-1.5">
                  {coverage && (
                    <ul className="m-0 grid list-none gap-1 p-0">
                      {coverage.areas.map(({ area, status, limitation }) => (
                        <li key={area}>
                          <strong className="font-semibold text-pass-ink">
                            {areaNames[area]}: {statusLabels[status]}
                          </strong>
                          {limitation ? ` — ${limitation}` : ""}
                        </li>
                      ))}
                    </ul>
                  )}
                  {scope ? (
                    <>
                      <p className="m-0">
                        <strong className="font-semibold text-pass-ink">
                          이 판정이 다루는 범위
                        </strong>
                        : {scope.included.join(" · ")}
                      </p>
                      <p className="m-0">{scope.excluded}</p>
                    </>
                  ) : (
                    <>
                      <p className="m-0">
                        <strong className="font-semibold text-pass-ink">
                          이 판정이 다루는 범위
                        </strong>
                        : 여행자 본인이 쓸 약을 본인이 직접 휴대해 목적지에
                        입국하는 시점
                      </p>
                      <p className="m-0">
                        국제우편 발송·대리 운반·판매·양도·주사제는 다루지
                        않습니다.
                      </p>
                    </>
                  )}
                  {!coverage && (
                    <p className="m-0">
                      조회를 완료하면 목적지별 규제 영역 검토 범위와 판정 한계를
                      함께 확인할 수 있어요.
                    </p>
                  )}
                </section>

                <hr className="m-0 border-0 border-t border-solid border-pass-line" />

                <div className="grid min-w-0 gap-1">
                  {metadata ? (
                    <p className="m-0">
                      정책 버전 {metadata.policyVersion} · 검토일{" "}
                      {metadata.reviewedOn}
                      <br />
                      품목 데이터 {metadata.medicationDataVersion}
                      <br />
                      {metadata.disclaimer}
                    </p>
                  ) : (
                    <p className="m-0">
                      의약품 조회를 실행하면 적용된 정책 버전·검토일·품목 데이터
                      정보를 확인할 수 있어요.
                    </p>
                  )}
                  <p className="m-0">
                    법적·의학적 자문이나 공식 통관 허가를 제공하지 않습니다.
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2 mobile:grid-cols-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSourcesFailed(false);
                      setSourcesOpen(true);
                    }}
                    data-action="판정 공식 출처 팝업 열기"
                    className="col-span-2 w-full cursor-pointer rounded-xl border border-solid border-pass-line bg-pass-bg px-3 py-2 text-left text-xs font-semibold text-pass-ink transition-colors hover:bg-pass-pale mobile:col-span-1"
                  >
                    판정에 참고한 공식 출처
                  </button>
                  <button
                    type="button"
                    onClick={handleAcknowledge}
                    data-action="주의 사항 안내 확인"
                    className="col-span-1 w-full cursor-pointer rounded-xl border-0 bg-pass-coral px-3 py-2 text-center text-xs font-bold text-white transition-colors hover:bg-pass-coral-hover"
                  >
                    확인했습니다.
                  </button>
                </div>
              </div>
              <span
                aria-hidden="true"
                className="yakgwa-bubble-tail-border pointer-events-none absolute left-full bottom-[28px] h-6 w-[60px] bg-pass-coral max-[1160px]:bottom-[30px] max-[1160px]:h-5 max-[1160px]:w-5"
              />
              <span
                aria-hidden="true"
                className="yakgwa-bubble-tail-fill pointer-events-none absolute left-[calc(100%-2.5px)] bottom-[30px] h-5 w-[52px] bg-pass-panel max-[1160px]:bottom-[31px] max-[1160px]:h-[18px] max-[1160px]:w-[18px]"
              />
            </aside>
          )}
          {(!effectiveAcknowledged || ckPopping) && (
            <span className="pointer-events-none absolute bottom-[calc(100%+10px)] left-1/2 -translate-x-1/2">
              <img
                src="/images/design/yakgwa-icon_CK.png"
                alt=""
                draggable={false}
                className={`block size-[52px] object-contain ${ckPopping ? "yakgwa-ck-pop-out" : ""}`}
              />
            </span>
          )}
          <button
            type="button"
            onClick={handleToggle}
            aria-expanded={visibleOpen}
            aria-controls={visibleOpen ? panelId : undefined}
            aria-label="주의 사항 안내"
            data-action="약과 정책 안내 토글"
            className="yakgwa-float-button pointer-events-auto relative flex size-[84px] cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pass-focus"
          >
            <img
              src="/images/design/yakgwa-icon.png"
              alt=""
              draggable={false}
              data-paused={visibleOpen ? "true" : "false"}
              className="yakgwa-float-spin size-[84px] object-contain drop-shadow-[0_4px_10px_rgba(19,35,58,0.18)]"
            />
          </button>
        </div>
      </div>
      {sourcesOpen && !hidden && (
        <DesignModal
          title="판정에 참고한 공식 출처"
          closeVariant="login"
          dialogClassName="yakgwa-sources-modal"
          titleClassName="text-[24px]! text-pass-link mobile:text-[20px]!"
          onClose={() => setSourcesOpen(false)}
        >
          <div className="max-h-[min(64dvh,480px)] overflow-y-auto overscroll-contain pr-2 text-xs/[1.65] [scrollbar-width:thin] [&>div+div]:mt-3 [&>div+div]:border-0 [&>div+div]:border-t [&>div+div]:border-solid [&>div+div]:border-pass-line [&>div+div]:pt-3">
            {sourcesLoading && dbSources === null ? (
              <p className="m-0">공식 출처를 불러오는 중이에요.</p>
            ) : dbSources !== null ? (
              <EvidenceSources evidence={dbSources} />
            ) : referenceSources.length > 0 ? (
              <EvidenceSources evidence={resultEvidenceOf(referenceSources)} />
            ) : sourcesFailed ? (
              <p className="m-0">공식 출처를 불러오지 못했어요.</p>
            ) : (
              <p className="m-0">연결된 공식 근거가 없어요.</p>
            )}
          </div>
        </DesignModal>
      )}
    </>
  );
}
