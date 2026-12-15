import {
  PhotoReadError,
  type PhotoReader,
} from "../clients/medication-photo-reader.js";
import type {
  MedicationPhoto,
  PhotoReading,
  PhotoSearchResult,
} from "../entity/medication-photo.js";
import type { MedicationSearchResult } from "../entity/medication-search.js";
import type { PolicyCatalog } from "./policy-catalog.js";
import { fail, ok, type Result } from "./result.js";

const MAX_CANDIDATES = 5;
const MIN_SCORE = 0.3;
// 제품명 끝의 제형. 이름 검색어를 짧게 만들 때 뗀다(예: 타이레놀정 → 타이레놀).
const DOSAGE_SUFFIX = /(연질캡슐|서방정|캡슐|시럽|과립|정|액|환|산|주)$/;
const AMOUNT =
  /\d+(?:\.\d+)?\s*(?:mg|mcg|μg|g|ml|밀리그램|밀리그람|마이크로그램|그램|그람|밀리리터|㎎|㎖)/gi;

const PARENTHESES = /[(（][^)）]*[)）]/g;
const MILLIGRAM = /(\d+(?:\.\d+)?)\s*(?:mg|밀리그램|밀리그람|㎎)/i;

/** 비교용 이름: 괄호 안(성분 표기)·함량 표기·공백·기호를 지우고 소문자로 맞춘다. */
export function normalizeName(name: string) {
  return name
    .replace(PARENTHESES, "")
    .replace(AMOUNT, "")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .toLowerCase();
}

function bigrams(text: string) {
  const grams = new Map<string, number>();
  const chars = [...text];
  if (chars.length === 1) grams.set(text, 1);
  for (let i = 0; i < chars.length - 1; i++) {
    const gram = chars[i] + chars[i + 1];
    grams.set(gram, (grams.get(gram) ?? 0) + 1);
  }
  return grams;
}

/** 두 이름의 글자 쌍(bigram)이 얼마나 겹치는지(Dice 계수, 0~1). */
export function nameSimilarity(a: string, b: string) {
  const left = bigrams(normalizeName(a));
  const right = bigrams(normalizeName(b));
  let overlap = 0;
  let total = 0;
  for (const count of left.values()) total += count;
  for (const count of right.values()) total += count;
  for (const [gram, count] of left)
    overlap += Math.min(count, right.get(gram) ?? 0);
  return total === 0 ? 0 : (2 * overlap) / total;
}

/** DB의 이름 검색(포함 검색)에 던질 검색어. 정확한 이름이 안 맞아도 앞부분으로 후보를 모은다. */
export function searchTerms(reading: PhotoReading) {
  const terms = new Set<string>();
  for (const raw of [reading.productName, ...reading.ingredients]) {
    if (!raw) continue;
    const name = normalizeName(raw);
    const stem = name.replace(DOSAGE_SUFFIX, "");
    for (const term of [name, stem, [...stem].slice(0, 3).join("")]) {
      if ([...term].length >= 2) terms.add(term);
    }
  }
  return [...terms];
}

/** 제품명에 적힌 mg 함량이 품목의 함량 중 하나와 같으면 true. 이름이 같은 다른 함량 품목을 가른다. */
function sameMilligrams(name: string, medication: MedicationSearchResult) {
  const written = MILLIGRAM.exec(name)?.[1];
  return (
    written !== undefined &&
    medication.strengths.some(
      ({ amount, amountUnit }) =>
        amountUnit === "mg" &&
        amount !== null &&
        Number(amount) === Number(written)
    )
  );
}

export function rankCandidates(
  reading: PhotoReading,
  found: MedicationSearchResult[]
) {
  const name = reading.productName;
  if (!name) return [];
  return found
    .map((medication) => ({
      score:
        Math.round(
          Math.min(
            1,
            nameSimilarity(name, medication.productName) +
              (sameMilligrams(name, medication) ? 0.1 : 0)
          ) * 100
        ) / 100,
      medication,
    }))
    .filter(({ score }) => score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_CANDIDATES);
}

export type PhotoSearchFailure =
  | "invalid_photo_request"
  | "photo_reader_unavailable"
  | "photo_unreadable"
  | "policy_release_unavailable";

export type SearchByPhoto = (
  photo: MedicationPhoto
) => Promise<Result<PhotoSearchResult, PhotoSearchFailure>>;

/** 사진을 읽고, 읽은 이름으로 우리 DB 품목을 찾아 가까운 순으로 돌려준다. */
export function createSearchByPhoto(
  reader: PhotoReader,
  catalog: Pick<PolicyCatalog, "searchMedications">
): SearchByPhoto {
  return async (photo) => {
    let reading: PhotoReading;
    try {
      reading = await reader(photo);
    } catch (error) {
      if (error instanceof PhotoReadError) {
        if (error.status === 422) return fail("invalid_photo_request");
        if (error.status === 503) return fail("photo_reader_unavailable");
        return fail("photo_unreadable");
      }
      return fail("photo_reader_unavailable");
    }
    if (!reading.isMedication || !reading.productName) {
      return ok({ reading, candidates: [] });
    }
    const found = new Map<string, MedicationSearchResult>();
    for (const term of searchTerms(reading)) {
      const result = await catalog.searchMedications(term);
      if (!result.ok) return result;
      for (const medication of result.value)
        found.set(medication.medicationId, medication);
    }
    return ok({
      reading,
      candidates: rankCandidates(reading, [...found.values()]),
    });
  };
}
