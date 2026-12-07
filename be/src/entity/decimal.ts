import { z } from "zod";

/** 0 이상의 십진수. 숫자나 숫자 문자열로 받아 정밀도를 유지한 문자열로 바꾼다. */
export const decimal = z
  .union([z.number().nonnegative(), z.string().regex(/^\d+(?:\.\d+)?$/)])
  .transform(String);
