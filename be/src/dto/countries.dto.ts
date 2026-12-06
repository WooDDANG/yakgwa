import { z } from "zod";

const country = z.object({
  code: z.string().regex(/^[A-Z]{2}$/),
  code3: z.string().regex(/^[A-Z]{3}$/),
  name: z.string(),
});

export const countriesResult = z.object({
  origin: country,
  destinations: z.array(country),
});

export type CountriesResponse = z.infer<typeof countriesResult>;
