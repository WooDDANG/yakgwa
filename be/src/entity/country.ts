import countries from "i18n-iso-countries";

const countryNames = new Intl.DisplayNames(["ko"], { type: "region" });
export const originCountry = { code: "KR", code3: "KOR", name: "대한민국" };

export function countryName(code: string) {
  return countryNames.of(code) ?? code;
}

export function country(code: string) {
  const code3 = countries.alpha2ToAlpha3(code);
  return code3 ? { code, code3, name: countryName(code) } : null;
}
