import { useCallback, useEffect, useRef, useState } from "react";
import { classifyApiFailure, getJson } from "../../api/client";
import type { ApiFailure } from "../../api/client";
import type { DecisionStatus } from "../assessment/types";

// BE 조회 기록 목록(`GET /api/assessments/history`)의 기록 카드 형태를 따른다.
export type HistorySummary = {
  historyId: string;
  assessedAt: string;
  origin: string;
  destination: string;
  policyVersion: string;
  thumbnailUrl: string | null;
  medicationCount: number;
  items: {
    medicationId: string;
    productName: string;
    status: DecisionStatus;
    displayLabel: string;
  }[];
};

type HistoryPage = { histories: HistorySummary[]; nextCursor: string | null };

export type HistoryList =
  | { status: "loading" }
  | { status: "error"; failure: ApiFailure }
  | {
      status: "success";
      histories: HistorySummary[];
      nextCursor: string | null;
      loadingMore: boolean;
      loadMoreFailure: ApiFailure | null;
    };

/** 조회 기록 하나(`/api/assessments/history/{historyId}`)의 경로 */
export function historyItemPath(historyId: string) {
  return `/assessments/history/${encodeURIComponent(historyId)}`;
}

function historyPath(limit: number, cursor?: string) {
  const query = new URLSearchParams({ limit: String(limit) });
  if (cursor) query.set("cursor", cursor);
  return `/assessments/history?${query}`;
}

/** 이 브라우저 세션의 조회 기록을 최신순으로 limit개씩 불러온다. */
export function useHistoryList(limit: number) {
  const [list, setList] = useState<HistoryList>({ status: "loading" });
  // 다시 불러오기 전의 늦은 응답이 최신 목록을 덮어쓰지 않도록 요청 차수를 센다.
  const generation = useRef(0);

  const reload = useCallback(async () => {
    const current = ++generation.current;
    try {
      const page = await getJson<HistoryPage>(historyPath(limit));
      if (current !== generation.current) return;
      setList({
        status: "success",
        ...page,
        loadingMore: false,
        loadMoreFailure: null,
      });
    } catch (error) {
      if (current !== generation.current) return;
      setList({ status: "error", failure: classifyApiFailure(error) });
    }
  }, [limit]);

  useEffect(() => {
    void reload();
    return () => {
      generation.current += 1;
    };
  }, [reload]);

  async function loadMore() {
    if (list.status !== "success" || !list.nextCursor || list.loadingMore)
      return;
    const current = generation.current;
    setList({ ...list, loadingMore: true, loadMoreFailure: null });
    const updateSuccess = (
      patch: (
        previous: Extract<HistoryList, { status: "success" }>
      ) => Partial<Extract<HistoryList, { status: "success" }>>
    ) =>
      setList((previous) =>
        previous.status === "success"
          ? { ...previous, ...patch(previous) }
          : previous
      );

    try {
      const page = await getJson<HistoryPage>(
        historyPath(limit, list.nextCursor)
      );
      if (current !== generation.current) return;
      updateSuccess((previous) => ({
        histories: [...previous.histories, ...page.histories],
        nextCursor: page.nextCursor,
        loadingMore: false,
      }));
    } catch (error) {
      if (current !== generation.current) return;
      updateSuccess(() => ({
        loadingMore: false,
        loadMoreFailure: classifyApiFailure(error),
      }));
    }
  }

  /** 삭제된 기록을 목록에서 뺀다. */
  function removeFromList(historyId: string) {
    setList((previous) =>
      previous.status === "success"
        ? {
            ...previous,
            histories: previous.histories.filter(
              (history) => history.historyId !== historyId
            ),
          }
        : previous
    );
  }

  return { list, reload, loadMore, removeFromList };
}
