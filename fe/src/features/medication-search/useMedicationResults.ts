import { useEffect, useState } from "react";
import { classifyApiFailure, getJson } from "../../api/client";
import type { ApiFailure } from "../../api/client";
import type { Medication } from "./types";

export type MedicationResults =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "success"; medications: Medication[] }
  | { status: "error"; failure: ApiFailure };

const SEARCH_DELAY_MS = 250;
// BE 검색 API는 q가 1자 이상 필수라, 빈 검색어 전체 목록은 대표 제형·단위 키워드로 합쳐 조회한다.
const ALL_MEDICATION_QUERIES = [
  "정",
  "캡슐",
  "액",
  "시럽",
  "연고",
  "크림",
  "산",
  "주",
  "mg",
] as const;

type UseMedicationResultsOptions = {
  loadAllWhenEmpty?: boolean;
};

async function fetchAllMedications(signal: AbortSignal): Promise<Medication[]> {
  const outcomes = await Promise.allSettled(
    ALL_MEDICATION_QUERIES.map((keyword) => {
      const params = new URLSearchParams({ q: keyword });
      return getJson<{ medications: Medication[] }>(
        `/medications?${params}`,
        signal
      );
    })
  );
  const byId = new Map<string, Medication>();
  let succeeded = false;
  let lastError: unknown = null;
  for (const outcome of outcomes) {
    if (outcome.status === "fulfilled") {
      succeeded = true;
      for (const medication of outcome.value.medications) {
        byId.set(medication.medicationId, medication);
      }
    } else {
      lastError = outcome.reason;
    }
  }
  if (!succeeded) throw lastError;
  return [...byId.values()];
}

export function useMedicationResults(
  query: string,
  options?: UseMedicationResultsOptions
): MedicationResults {
  const trimmed = query.trim();
  const loadAll = Boolean(options?.loadAllWhenEmpty);
  const activeKey = trimmed || (loadAll ? "" : null);
  const [settled, setSettled] = useState<{
    query: string;
    results: MedicationResults;
  } | null>(null);

  useEffect(() => {
    if (activeKey === null) return;
    const controller = new AbortController();
    const run = () => {
      const request = activeKey
        ? getJson<{ medications: Medication[] }>(
            `/medications?${new URLSearchParams({ q: activeKey })}`,
            controller.signal
          ).then(({ medications }) => medications)
        : fetchAllMedications(controller.signal);

      request.then(
        (medications) => {
          if (controller.signal.aborted) return;
          setSettled({
            query: activeKey,
            results: { status: "success", medications },
          });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setSettled({
            query: activeKey,
            results: { status: "error", failure: classifyApiFailure(error) },
          });
        }
      );
    };

    if (!activeKey) {
      run();
      return () => controller.abort();
    }

    const timer = window.setTimeout(run, SEARCH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeKey]);

  if (activeKey === null) return { status: "idle" };
  if (settled?.query !== activeKey) return { status: "loading" };
  return settled.results;
}
