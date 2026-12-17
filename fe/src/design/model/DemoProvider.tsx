import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  ApiError,
  classifyApiFailure,
  deleteResource,
  getJson,
  patchJson,
  postAction,
  postJson,
} from "../../api/client";
import { apiFailureMessage } from "../../api/failureMessages";
import { assessmentErrorMessage } from "../../features/assessment/useAssessment";
import type {
  AssessmentResponse,
  FollowUpAnswer,
} from "../../features/assessment/types";
import { useCountries } from "../../features/countries/useCountries";
import type { HistoryDetail } from "../../features/history/historyDetail";
import {
  historyItemPath,
  type HistorySummary,
} from "../../features/history/useHistoryList";
import type { Medication } from "../../features/medication-search/types";
import {
  emptyTrip,
  medicationOf,
  rememberCountries,
  rememberMedication,
} from "./catalog";
import {
  passFromAssessment,
  passFromHistoryDetail,
  passFromHistorySummary,
} from "./passes";
import type { DemoPass, DemoSession, DemoTrip } from "./types";
import { validTravel } from "../lookup/validation";
import {
  DEFAULT_PROFILE_MASCOT,
  resolveProfileMascot,
  type ProfileMascotId,
} from "../profile/profileMascot";
import { resultPath } from "./resultPath";
import { DemoContext } from "./DemoContext";
import NotificationBar from "../components/NotificationBar";

// shortcut: 조회 기록은 최근 50건만 불러온다, 더 많이 쌓이면 nextCursor로 이어 받기.
const HISTORY_LIMIT = 50;
type AccountProfile = {
  name: string;
  email: string;
  profileMascot?: string | null;
  noticeAcknowledged?: boolean;
};

// 시연용으로 모든 약의 1일 복용량을 1회분으로 고정해 처음부터 판정한다. 직접 한 답이 있으면 그 답이 우선한다.
function withFixedDoses(
  trip: DemoTrip,
  answers: FollowUpAnswer[]
): FollowUpAnswer[] {
  const answered = new Set(answers.map(({ questionId }) => questionId));
  const fixed = trip.items.flatMap(({ medicationId, unit }) =>
    unit && !answered.has(`medication.dailyDose:${medicationId}`)
      ? [
          {
            questionId: `medication.dailyDose:${medicationId}`,
            value: { amount: 1, unit },
          },
        ]
      : []
  );
  return [...fixed, ...answers];
}

export function DemoProvider({ children }: { children: ReactNode }) {
  const countries = useCountries();
  const [session, setSession] = useState<DemoSession>(null);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [profileEmail, setProfileEmail] = useState("");
  const [profileMascot, setProfileMascotState] = useState<ProfileMascotId>(
    DEFAULT_PROFILE_MASCOT
  );
  const [noticeAcknowledged, setNoticeAcknowledged] = useState(false);
  const [trip, setTrip] = useState<DemoTrip>(() => emptyTrip());
  const [result, setResult] = useState<DemoPass | null>(null);
  const [histories, setHistories] = useState<DemoPass[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [caution, setCaution] = useState(true);
  const [notice, setNotice] = useState<{
    message: string;
    id: number;
    tone: "info" | "error";
  } | null>(null);
  const noticeId = useRef(0);
  const historyGeneration = useRef(0);
  const authGeneration = useRef(0);
  const notify = useCallback(
    (message: string, tone: "info" | "error" = "info") => {
      noticeId.current += 1;
      setNotice({ message, tone, id: noticeId.current });
    },
    []
  );
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const originCode =
    countries.status === "success" ? countries.origin.code : "";
  if (countries.status === "success") {
    rememberCountries([countries.origin, ...countries.destinations]);
  }
  // 출발 국가는 BE가 정한 한 곳뿐이라, 처음 불러왔을 때 한 번만 입력에 채운다(사용자가 비울 수 있다).
  const [filledOrigin, setFilledOrigin] = useState("");
  if (originCode && filledOrigin !== originCode) {
    setFilledOrigin(originCode);
    setTrip((previous) =>
      previous.origin ? previous : { ...previous, origin: originCode }
    );
  }

  const loadHistories = useCallback(async () => {
    const current = ++historyGeneration.current;
    const requestSession = authGeneration.current;
    setHistoryLoading(true);
    try {
      const page = await getJson<{ histories: HistorySummary[] }>(
        `/assessments/history?limit=${HISTORY_LIMIT}`
      );
      if (
        current !== historyGeneration.current ||
        requestSession !== authGeneration.current
      )
        return false;
      setHistories(page.histories.map(passFromHistorySummary));
      return true;
    } catch (error) {
      if (
        current !== historyGeneration.current ||
        requestSession !== authGeneration.current
      )
        return false;
      notify(apiFailureMessage(classifyApiFailure(error)), "error");
      return false;
    } finally {
      if (current === historyGeneration.current) setHistoryLoading(false);
    }
  }, [notify]);

  const assess = useCallback(
    async (
      target: DemoTrip,
      answers: FollowUpAnswer[] = [],
      sessionId?: string
    ): Promise<string | false> => {
      const requestSession = authGeneration.current;
      try {
        const response = await postJson<AssessmentResponse>("/assessments", {
          destination: target.destination,
          medications: target.items.map(({ medicationId, quantity, unit }) => ({
            medicationId,
            ...(quantity && unit ? { quantity: Number(quantity), unit } : {}),
          })),
          answers: withFixedDoses(target, answers),
          ...(target.mode === "detailed" &&
            validTravel(target) && {
              trip: {
                purpose: target.purpose,
                startDate: target.startDate,
                stayDays: target.stayDays,
              },
            }),
          ...(sessionId && { sessionId }),
        });
        if (requestSession !== authGeneration.current) return false;
        setResult(passFromAssessment(response, target));
        if (session === "member") void loadHistories();
        return resultPath(
          session === "member" ? response.historyId : undefined
        );
      } catch (error) {
        if (requestSession !== authGeneration.current) return false;
        notify(assessmentErrorMessage(error), "error");
        return false;
      }
    },
    [session, loadHistories, notify]
  );
  const submitLookup = useCallback(() => assess(trip), [assess, trip]);
  const answerFollowUps = useCallback(
    (answers: FollowUpAnswer[]) =>
      result
        ? assess(result.trip, answers, result.sessionId)
        : Promise.resolve(false as const),
    [assess, result]
  );

  const enter = useCallback(
    (account: AccountProfile) => {
      setSession("member");
      setProfileName(account.name);
      setProfileEmail(account.email);
      setProfileMascotState(resolveProfileMascot(account.profileMascot));
      setNoticeAcknowledged(Boolean(account.noticeAcknowledged));
      void loadHistories();
    },
    [loadHistories]
  );
  // 새로고침해도 로그인이 이어지도록 세션 쿠키로 계정을 되찾는다. 비회원이면 아무것도 하지 않는다.
  useEffect(() => {
    const current = ++authGeneration.current;
    let active = true;
    getJson<AccountProfile>("/auth/me")
      .then(
        (account) => {
          if (active && current === authGeneration.current) enter(account);
        },
        () => undefined
      )
      .finally(() => {
        if (active && current === authGeneration.current)
          setSessionChecked(true);
      });
    return () => {
      active = false;
    };
  }, [enter]);
  const authenticate = useCallback(
    async (
      path: "/auth/login" | "/auth/signup",
      body: Record<string, string>
    ) => {
      const current = ++authGeneration.current;
      try {
        const account = await postJson<AccountProfile>(path, body);
        if (current !== authGeneration.current)
          return "새로운 로그인 요청이 있어 이전 요청을 취소했어요.";
        enter(account);
        return null;
      } catch (error) {
        const code = error instanceof ApiError ? error.code : undefined;
        if (code === "INVALID_CREDENTIALS")
          return "이메일 또는 비밀번호가 맞지 않아요.";
        if (code === "EMAIL_TAKEN") return "이미 가입한 이메일이에요.";
        if (code === "INVALID_AUTH_REQUEST")
          return "이메일 형식과 8자 이상의 비밀번호를 확인해 주세요.";
        return apiFailureMessage(classifyApiFailure(error));
      } finally {
        if (current === authGeneration.current) setSessionChecked(true);
      }
    },
    [enter]
  );
  const setProfileMascot = useCallback(
    (mascot: ProfileMascotId) => {
      setProfileMascotState(mascot);
      if (session !== "member") return;
      const current = authGeneration.current;
      void patchJson<AccountProfile>("/auth/me", { profileMascot: mascot })
        .then((account) => {
          if (current !== authGeneration.current) return;
          if (account.profileMascot !== undefined) {
            setProfileMascotState(resolveProfileMascot(account.profileMascot));
          }
        })
        .catch(() => {
          // 저장 실패 시 현재 화면 상태는 유지한다.
        });
    },
    [session]
  );
  const acknowledgeNotice = useCallback(async () => {
    setNoticeAcknowledged(true);
    if (session !== "member") return;
    const current = authGeneration.current;
    try {
      const account = await patchJson<AccountProfile>("/auth/me", {
        noticeAcknowledged: true,
      });
      if (current !== authGeneration.current) return;
      setNoticeAcknowledged(Boolean(account.noticeAcknowledged));
    } catch {
      // 저장 실패 시 현재 화면 상태는 유지한다.
    }
  }, [session]);
  const renameProfile = useCallback(
    async (name: string) => {
      try {
        const current = authGeneration.current;
        const account = await patchJson<AccountProfile>("/auth/me", { name });
        if (current !== authGeneration.current) return false;
        setProfileName(account.name);
        setProfileEmail(account.email);
        return true;
      } catch (error) {
        notify(apiFailureMessage(classifyApiFailure(error)), "error");
        return false;
      }
    },
    [notify]
  );

  const openPass = useCallback(
    async (pass: Pick<DemoPass, "id">, signal?: AbortSignal) => {
      const requestSession = authGeneration.current;
      try {
        const detail = await getJson<HistoryDetail>(historyItemPath(pass.id));
        if (signal?.aborted || requestSession !== authGeneration.current)
          return false;
        // 이름·성분·단위를 그리려면 약 정보가 필요하다. 못 찾은 품목은 이름만 보인다.
        const found = await Promise.allSettled(
          detail.input.medications.map(({ medicationId }) =>
            medicationOf(medicationId)
              ? Promise.resolve(medicationOf(medicationId) as Medication)
              : getJson<Medication>(
                  `/medications/${encodeURIComponent(medicationId)}`
                )
          )
        );
        if (signal?.aborted || requestSession !== authGeneration.current)
          return false;
        for (const medication of found) {
          if (medication.status === "fulfilled")
            rememberMedication(medication.value);
        }
        setResult(passFromHistoryDetail(pass.id, detail));
        return true;
      } catch (error) {
        if (signal?.aborted || requestSession !== authGeneration.current)
          return false;
        const failure = classifyApiFailure(error);
        notify(
          error instanceof ApiError && failure === "not-found"
            ? "이미 삭제된 기록이에요."
            : apiFailureMessage(failure),
          "error"
        );
        return false;
      }
    },
    [notify]
  );

  function resetTrip() {
    setTrip(emptyTrip(originCode));
    setResult(null);
  }
  async function logout() {
    const current = ++authGeneration.current;
    try {
      await postAction("/auth/logout");
      if (current !== authGeneration.current) return false;
      historyGeneration.current += 1;
      setSession(null);
      setSessionChecked(true);
      setProfileName("");
      setProfileEmail("");
      setProfileMascotState(DEFAULT_PROFILE_MASCOT);
      setNoticeAcknowledged(false);
      setHistories([]);
      setHistoryLoading(false);
      resetTrip();
      notify("로그아웃했어요.");
      return true;
    } catch (error) {
      if (current === authGeneration.current) {
        setSessionChecked(true);
        notify(apiFailureMessage(classifyApiFailure(error)), "error");
      }
      return false;
    }
  }
  async function removeHistory(id: string) {
    const requestSession = authGeneration.current;
    try {
      await deleteResource(historyItemPath(id));
      if (requestSession !== authGeneration.current) return false;
      setHistories((previous) => previous.filter((pass) => pass.id !== id));
      notify("기록을 삭제했어요.");
      return true;
    } catch (error) {
      if (requestSession !== authGeneration.current) return false;
      notify(apiFailureMessage(classifyApiFailure(error)), "error");
      return false;
    }
  }
  async function clearHistory() {
    const requestSession = authGeneration.current;
    const outcomes = await Promise.allSettled(
      histories.map(({ id }) => deleteResource(historyItemPath(id)))
    );
    if (requestSession !== authGeneration.current) return false;
    if (!(await loadHistories())) return false;
    const failed = outcomes.some(({ status }) => status === "rejected");
    notify(
      failed
        ? "일부 기록을 지우지 못했어요. 잠시 후 다시 시도해 주세요."
        : "조회 기록을 모두 비웠어요.",
      failed ? "error" : "info"
    );
    return !failed;
  }

  return (
    <DemoContext.Provider
      value={{
        session,
        sessionChecked,
        profileName,
        profileEmail,
        profileMascot,
        setProfileMascot,
        noticeAcknowledged,
        acknowledgeNotice,
        enterGuest: () => {
          authGeneration.current += 1;
          setSessionChecked(true);
          setSession("guest");
          setProfileMascotState(DEFAULT_PROFILE_MASCOT);
          setNoticeAcknowledged(false);
          resetTrip();
        },
        signIn: (email, password) =>
          authenticate("/auth/login", { email, password }),
        signUp: (name, email, password) =>
          authenticate("/auth/signup", { name, email, password }),
        renameProfile,
        logout,
        countries,
        trip,
        setTrip,
        resetTrip,
        result,
        submitLookup,
        answerFollowUps,
        openPass,
        histories,
        historyLoading,
        removeHistory,
        clearHistory,
        caution,
        setCaution,
        notify,
      }}
    >
      {children}
      {notice && (
        <NotificationBar
          key={notice.id}
          message={notice.message}
          tone={notice.tone}
        />
      )}
    </DemoContext.Provider>
  );
}
