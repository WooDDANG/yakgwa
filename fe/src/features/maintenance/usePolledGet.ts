import { useEffect, useState } from "react";
import { classifyApiFailure, getJson } from "../../api/client";
import type { ApiFailure } from "../../api/client";

export type PolledState<T> =
  | { status: "loading" }
  | { status: "error"; failure: ApiFailure; retry: () => void }
  | { status: "success"; data: T };

type Settled<T> =
  { status: "error"; failure: ApiFailure } | { status: "success"; data: T };

/**
 * path의 JSON을 불러오고, `keepPolling`이 true인 동안 `intervalMs`마다 다시 불러온다.
 * path가 바뀌면 이전 요청을 취소하고 늦게 도착한 이전 응답을 버린다. 처음 불러온 뒤의 갱신 실패는
 * 화면을 오류로 바꾸지 않고 마지막으로 읽은 값을 보여 준 채 다음 간격에 다시 시도한다(404는 예외).
 */
export function usePolledGet<T>(
  path: string,
  keepPolling: (data: T) => boolean,
  intervalMs: number
): PolledState<T> {
  const [attempt, setAttempt] = useState(0);
  const key = `${attempt}:${path}`;
  const [settled, setSettled] = useState<{
    key: string;
    state: Settled<T>;
  } | null>(null);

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
          if (keepPolling(data)) timer = setTimeout(load, intervalMs);
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          const failure = classifyApiFailure(error);
          // 실행이 사라졌으면(404) 낡은 내용을 계속 보여 주지 않고 오류로 바꾼다.
          if (loaded && failure !== "not-found") {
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
  }, [key, path, keepPolling, intervalMs]);

  if (settled?.key !== key) return { status: "loading" };
  if (settled.state.status === "error") {
    return { ...settled.state, retry: () => setAttempt((value) => value + 1) };
  }
  return settled.state;
}
