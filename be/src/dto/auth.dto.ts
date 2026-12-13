import { z } from "zod";

const email = z
  .email()
  .max(191)
  .transform((value) => value.toLowerCase());
const name = z.string().trim().min(1).max(64);
const password = z.string().min(8).max(128);

export const signupRequest = z.strictObject({ email, password, name });
export const loginRequest = z.strictObject({
  email,
  password: z.string().min(1).max(128),
});
export const profileRequest = z.strictObject({ name });

export const accountResponse = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
});
export type AccountResponse = z.infer<typeof accountResponse>;
