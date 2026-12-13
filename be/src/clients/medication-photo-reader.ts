import { z } from "zod";
import type {
  MedicationPhoto,
  PhotoReading,
} from "../entity/medication-photo.js";

/** AI 서버가 사진에서 읽은 내용(snake_case). BE 형태로 바꿔 돌려준다. */
const aiReading = z.object({
  is_medication: z.boolean(),
  product_name: z.string().nullable(),
  ingredients: z.array(z.string()),
  dosage_form: z.string().nullable(),
  manufacturer: z.string().nullable(),
  confidence: z.enum(["high", "medium", "low"]),
});

export type PhotoReader = (photo: MedicationPhoto) => Promise<PhotoReading>;

/** 사진을 읽지 못한 까닭. 422는 사진이 잘못, 그 밖은 모델·설정 문제다. */
export class PhotoReadError extends Error {
  constructor(readonly status: number) {
    super(`AI 서버가 사진 읽기에 HTTP ${status}를 반환했다`);
  }
}

export function createPhotoReader(
  serviceUrl: string,
  token: string
): PhotoReader {
  const url = new URL("/vision/medication", serviceUrl);
  return async ({ image, mime }) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "x-internal-token": token,
        "content-type": "application/json",
      },
      body: JSON.stringify({ image, mime }),
      redirect: "error",
      // 무료 모델은 느릴 수 있어 여유를 둔다
      signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new PhotoReadError(response.status);
    }
    const body = aiReading.parse(await response.json());
    return {
      isMedication: body.is_medication,
      productName: body.product_name,
      ingredients: body.ingredients,
      dosageForm: body.dosage_form,
      manufacturer: body.manufacturer,
      confidence: body.confidence,
    };
  };
}
