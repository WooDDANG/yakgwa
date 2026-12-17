import { createContext } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { FollowUpAnswer } from "../../features/assessment/types";
import type { Countries } from "../../features/countries/useCountries";
import type { ProfileMascotId } from "../profile/profileMascot";
import type { DemoPass, DemoSession, DemoTrip } from "./types";

export type DemoContextValue = {
  session: DemoSession;
  /** 처음 열 때 서버 세션으로 로그인 여부를 확인하는 요청이 끝났는지. 끝나기 전에는 보호된 경로로 보내지 않는다. */
  sessionChecked: boolean;
  profileName: string;
  profileEmail: string;
  profileMascot: ProfileMascotId;
  setProfileMascot: (mascot: ProfileMascotId) => void;
  noticeAcknowledged: boolean;
  acknowledgeNotice: () => Promise<void>;
  /** 이름을 서버에 저장한다. 실패하면 안내를 띄우고 false. */
  renameProfile: (name: string) => Promise<boolean>;
  enterGuest: () => void;
  /** 성공하면 null, 실패하면 화면에 보일 안내 문구를 돌려준다. */
  signIn: (email: string, password: string) => Promise<string | null>;
  signUp: (
    name: string,
    email: string,
    password: string
  ) => Promise<string | null>;
  logout: () => Promise<boolean>;
  countries: Countries;
  trip: DemoTrip;
  setTrip: Dispatch<SetStateAction<DemoTrip>>;
  resetTrip: () => void;
  result: DemoPass | null;
  /** 판정에 성공하면 결과 경로를 돌려준다. 실패하면 안내를 띄우고 false를 돌려준다. */
  submitLookup: () => Promise<string | false>;
  /** 추가 질문에 답해 같은 판정 세션으로 다시 판정한다. 실패하면 안내를 띄우고 false. */
  answerFollowUps: (answers: FollowUpAnswer[]) => Promise<string | false>;
  /** 기록 ID로 당시 결과를 복원한다. 상세를 못 가져오면 안내를 띄우고 false. */
  openPass: (
    pass: Pick<DemoPass, "id">,
    signal?: AbortSignal
  ) => Promise<boolean>;
  histories: DemoPass[];
  historyLoading: boolean;
  removeHistory: (id: string) => Promise<boolean>;
  clearHistory: () => Promise<boolean>;
  caution: boolean;
  setCaution: (value: boolean) => void;
  notify: (message: string, tone?: "info" | "error") => void;
};
export const DemoContext = createContext<DemoContextValue | null>(null);
