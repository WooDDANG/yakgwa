import { useEffect, useState } from "react";
import { classifyApiFailure, getJson } from "./client";
import type { ApiFailure } from "./client";

export type ApiGetState<T> =
  | { status: "loading" }
  | { status: "error"; failure: ApiFailure; retry: () => void }
  | { status: "success"; data: T };

type Settled<T> =
  { status: "error"; failure: ApiFailure } | { status: "success"; data: T };

/**
 * path의 JSON을 불러온다. path가 바뀌거나 다시 시도하면 이전 요청을 취소하고,
 * 늦게 도착한 이전 응답이 최신 상태를 덮어쓰지 않도록 요청 키로 결과를 구분한다.
 */
export function useApiGet<T>(path: string): ApiGetState<T> {
  const [attempt, setAttempt] = useState(0);
  const key = `${attempt}:${path}`;
  const [settled, setSettled] = useState<{
    key: string;
    state: Settled<T>;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getJson<T>(path, controller.signal).then(
      (data) => setSettled({ key, state: { status: "success", data } }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setSettled({
          key,
          state: { status: "error", failure: classifyApiFailure(error) },
        });
      }
    );
    return () => controller.abort();
  }, [key, path]);

  if (settled?.key !== key) return { status: "loading" };
  if (settled.state.status === "error") {
    return {
      ...settled.state,
      retry: () => setAttempt((value) => value + 1),
    };
  }
  return settled.state;
}
