import { z } from "zod";

export const searchQuery = z.object({
  q: z.string().trim().min(1).max(100).meta({
    type: "string",
    description: "앞뒤 공백을 제거한 뒤 길이가 1~100이어야 합니다.",
  }),
});

const strength = z.object({
  whoInn: z.string(),
  amount: z.string().nullable(),
  amountUnit: z.string().nullable(),
  basisQuantity: z.string(),
  basisUnit: z.string(),
});

export const medicationSummary = z.object({
  medicationId: z.uuid(),
  productName: z.string(),
  manufacturer: z.string().nullable(),
  dosageForm: z.string().nullable(),
  category: z.string().nullable(),
  imageUrl: z.string().nullable(),
  strengths: z.array(strength),
});

export const searchResult = z.object({
  medications: z.array(medicationSummary),
});

export type MedicationSearchResponse = z.infer<typeof searchResult>;
