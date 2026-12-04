import { Decimal } from "decimal.js";

export interface AssessmentMedication {
  medicationId: string;
  quantity: number;
  unit: string;
}

export interface AssessmentData {
  policyVersion: string;
  policyCommitSha: string;
  medicationDataVersion: string;
  reviewedOn: string;
  productName: string;
  medicationClass: "OTC" | "PRESCRIPTION";
  ingredients: {
    ingredientId: string;
    whoInn: string;
    amount: string | null;
    amountUnit: string | null;
    basisQuantity: string;
    basisUnit: string;
  }[];
  rules: {
    id: string;
    type: string;
    parameters: unknown;
    effectiveFrom?: string;
    effectiveTo?: string | null;
    targetType: "ALL" | "INGREDIENTS" | "MEDICATION_CLASS";
    targetMedicationClass: "OTC" | "PRESCRIPTION" | null;
    targetIngredientIds: string[];
    evidence: {
      url: string;
      locator: string;
      authority?: string;
      checkedOn?: string;
    }[];
  }[];
}

export function assessMedication(
  input: AssessmentMedication,
  data: AssessmentData
) {
  const ingredientIds = new Set(
    data.ingredients.map(({ ingredientId }) => ingredientId)
  );
  const applicable = data.rules.filter((rule) => {
    if (
      (rule.effectiveFrom && rule.effectiveFrom > data.reviewedOn) ||
      (rule.effectiveTo && rule.effectiveTo < data.reviewedOn)
    )
      return false;
    switch (rule.targetType) {
      case "ALL":
        return true;
      case "MEDICATION_CLASS":
        return rule.targetMedicationClass === data.medicationClass;
      case "INGREDIENTS":
        return rule.targetIngredientIds.some((id) => ingredientIds.has(id));
    }
  });
  const rules = applicable.map((rule) => {
    const supported =
      rule.type === "prohibited" &&
      rule.evidence.length > 0 &&
      typeof rule.parameters === "object" &&
      rule.parameters !== null &&
      !Array.isArray(rule.parameters) &&
      Object.keys(rule.parameters).length === 0;
    return {
      ...rule,
      status: supported ? "PROHIBITED" : "UNKNOWN",
      reason: supported
        ? "적용 기준에 따라 반입이 금지됩니다."
        : "이 기준의 판정에 필요한 조건 또는 근거를 확인할 수 없습니다.",
    };
  });
  const prohibited = rules.some((rule) => rule.status === "PROHIBITED");
  const ingredients = new Map<string, AssessmentData["ingredients"]>();
  for (const ingredient of data.ingredients) {
    const entries = ingredients.get(ingredient.whoInn) ?? [];
    entries.push(ingredient);
    ingredients.set(ingredient.whoInn, entries);
  }
  const ingredientTotals = Array.from(ingredients, ([whoInn, entries]) => {
    const units = new Set(entries.map((entry) => entry.amountUnit));
    const unit = units.size === 1 ? entries[0].amountUnit : null;
    let subtotal = new Decimal(0);
    let known = 0;
    for (const entry of entries) {
      if (!unit || entry.amount === null || entry.basisUnit !== input.unit)
        continue;
      const basis = new Decimal(entry.basisQuantity);
      if (!basis.gt(0)) continue;
      subtotal = subtotal.plus(
        new Decimal(entry.amount).times(input.quantity).div(basis)
      );
      known++;
    }
    const amount = known === entries.length ? subtotal.toString() : null;
    return {
      whoInn,
      amount,
      unit,
      knownSubtotal: known ? subtotal.toString() : null,
    };
  });
  const status = prohibited ? "PROHIBITED" : "UNKNOWN";
  return {
    policyVersion: data.policyVersion,
    policyCommitSha: data.policyCommitSha,
    medicationDataVersion: data.medicationDataVersion,
    reviewedOn: data.reviewedOn,
    referenceSources: data.rules.flatMap((rule) => rule.evidence),
    medications: [
      {
        medicationId: input.medicationId,
        productName: data.productName,
        status,
        reason: prohibited
          ? "반입 금지 기준에 해당합니다."
          : "자동 판정에 필요한 적용 기준 또는 근거가 부족합니다.",
        rules,
        nextAction: prohibited
          ? "해당 의약품의 반입을 피하고 공식 안내를 확인하세요."
          : "출국 전에 관할 기관의 공식 안내를 확인하세요.",
      },
    ],
    counts: {
      PROHIBITED: Number(prohibited),
      UNKNOWN: Number(!prohibited),
      APPROVAL_REQUIRED: 0,
      NO_RESTRICTION_FOUND: 0,
    },
    ingredientTotals,
    questions: [],
    disclaimer:
      "이 결과는 여행 준비를 위한 참고 정보이며 공식 반입 허가를 대신하지 않습니다.",
  };
}
