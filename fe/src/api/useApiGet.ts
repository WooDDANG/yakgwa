import { useEffect, useState } from "react";
import { classifyApiFailure, getJson } from "./client";
import type { ApiFailure } from "./client";

export type ApiGetState<T> =
  | { status: "loading" }
  | { status: "error"; failure: ApiFailure; retry: () => void }
  | { status: "success"; data: T };

type Settled<T> =
  { status: "error"; failure: ApiFailure } | { status: "success"; data: T };

export type PollOptions<T> = {
  intervalMs: number;
  while: (data: T) => boolean;
};

/**
 * path의 JSON을 불러온다. path가 바뀌거나 다시 시도하면 이전 요청을 취소하고,
 * 늦게 도착한 이전 응답이 최신 상태를 덮어쓰지 않도록 요청 키로 결과를 구분한다.
 * `poll`을 넘기면 `while(data)`가 true인 동안 `intervalMs`마다 다시 불러온다.
 * 처음 불러온 뒤의 갱신 실패는 화면을 오류로 바꾸지 않고 마지막 값을 둔 채 다음 간격에 다시 시도한다(404는 예외).
 */
export function useApiGet<T>(
  path: string,
  poll?: PollOptions<T>
): ApiGetState<T> {
  const [attempt, setAttempt] = useState(0);
  const key = `${attempt}:${path}`;
  const [settled, setSettled] = useState<{
    key: string;
    state: Settled<T>;
  } | null>(null);
  const intervalMs = poll?.intervalMs;
  const shouldPoll = poll?.while;

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loaded = false;

    function load() {
      getJson<T>(path, controller.signal).then(
        (data) => {
          if (controller.signal.aborted) return;
          loaded = true;
          setSettled({ key, state: { status: "success", data } });
          if (shouldPoll && intervalMs !== undefined && shouldPoll(data)) {
            timer = setTimeout(load, intervalMs);
          }
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          const failure = classifyApiFailure(error);
          // 실행이 사라졌으면(404) 낡은 내용을 계속 보여 주지 않고 오류로 바꾼다.
          if (
            shouldPoll &&
            intervalMs !== undefined &&
            loaded &&
            failure !== "not-found"
          ) {
            timer = setTimeout(load, intervalMs);
            return;
          }
          setSettled({
            key,
            state: { status: "error", failure },
          });
        }
      );
    }
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [key, path, intervalMs, shouldPoll]);

  if (settled?.key !== key) return { status: "loading" };
  if (settled.state.status === "error") {
    return {
      ...settled.state,
      retry: () => setAttempt((value) => value + 1),
    };
  }
  return settled.state;
}
