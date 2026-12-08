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

export function useMedicationResults(query: string): MedicationResults {
  const trimmed = query.trim();
  const [settled, setSettled] = useState<{
    query: string;
    results: MedicationResults;
  } | null>(null);

  useEffect(() => {
    if (!trimmed) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: trimmed });
      getJson<{ medications: Medication[] }>(
        `/medications?${params}`,
        controller.signal
      ).then(
        ({ medications }) => {
          if (controller.signal.aborted) return;
          setSettled({
            query: trimmed,
            results: { status: "success", medications },
          });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setSettled({
            query: trimmed,
            results: { status: "error", failure: classifyApiFailure(error) },
          });
        }
      );
    }, SEARCH_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed]);

  if (!trimmed) return { status: "idle" };
  if (settled?.query !== trimmed) return { status: "loading" };
  return settled.results;
}
