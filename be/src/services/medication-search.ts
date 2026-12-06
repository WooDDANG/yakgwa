import type { MedicationSearchResult } from "../entity/medication-search.js";

export type { MedicationSearchResult } from "../entity/medication-search.js";

export type SearchMedications = (
  query: string
) => Promise<MedicationSearchResult[] | null>;
