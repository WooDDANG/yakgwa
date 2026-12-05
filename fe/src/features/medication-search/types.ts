export type CountryCode = "KR" | "JP" | "US" | "SG";

export type Country = {
  code: CountryCode;
  name: string;
  code3: string;
};

export type Medication = {
  id: string;
  name: string;
  ingredient: string;
  category: string;
};

export type SearchSnapshot = {
  id: string;
  departure: CountryCode;
  destination: CountryCode;
  medicationIds: string[];
};
