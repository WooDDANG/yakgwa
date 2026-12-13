import { createContext } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { FollowUpAnswer } from "../../features/assessment/types";
import type { Countries } from "../../features/countries/useCountries";
import type { DemoPass, DemoSession, DemoTrip } from "./types";

export type DemoContextValue = {
  session: DemoSession;
  profileName: string;
  setProfileName: (name: string) => void;
  enterGuest: () => void;
  login: (name?: string) => void;
  logout: () => void;
  countries: Countries;
  trip: DemoTrip;
  setTrip: Dispatch<SetStateAction<DemoTrip>>;
  resetTrip: () => void;
  result: DemoPass | null;
  /** 지금 입력으로 판정해 결과를 만든다. 실패하면 안내를 띄우고 false를 돌려준다. */
  submitLookup: () => Promise<boolean>;
  /** 추가 질문에 답해 같은 판정 세션으로 다시 판정한다. 실패하면 안내를 띄우고 false. */
  answerFollowUps: (answers: FollowUpAnswer[]) => Promise<boolean>;
  /** 조회 기록 카드를 결과 화면으로 연다. 상세를 못 가져오면 안내를 띄우고 false. */
  openPass: (pass: DemoPass) => Promise<boolean>;
  histories: DemoPass[];
  historyLoading: boolean;
  removeHistory: (id: string) => void;
  clearHistory: () => void;
  caution: boolean;
  setCaution: (value: boolean) => void;
  notify: (message: string, tone?: "info" | "error") => void;
};
export const DemoContext = createContext<DemoContextValue | null>(null);
