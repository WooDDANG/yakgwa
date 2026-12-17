import { z } from "zod";

const email = z
  .email()
  .max(191)
  .transform((value) => value.toLowerCase());
const name = z.string().trim().min(1).max(64);
const password = z.string().min(8).max(128);
const profileMascot = z.string().trim().min(1).max(64);

export const signupRequest = z.strictObject({ email, password, name });
export const loginRequest = z.strictObject({
  email,
  password: z.string().min(1).max(128),
});
export const profileRequest = z
  .strictObject({
    name: name.optional(),
    profileMascot: profileMascot.optional(),
    noticeAcknowledged: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.profileMascot !== undefined ||
      value.noticeAcknowledged !== undefined,
    { message: "변경할 필드가 하나 이상 필요합니다" }
  );

export const accountResponse = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  profileMascot: z.string().nullable(),
  noticeAcknowledged: z.boolean(),
});
export type AccountResponse = z.infer<typeof accountResponse>;
