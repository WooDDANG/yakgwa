const countryNames = new Intl.DisplayNames(["ko"], { type: "region" });

export function country(code: string) {
  return { code, name: countryNames.of(code) ?? code };
}
