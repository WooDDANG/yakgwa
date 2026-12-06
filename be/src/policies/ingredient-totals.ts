import { Decimal } from "decimal.js";
import type {
  AssessmentData,
  AssessmentSelection,
} from "../entity/assessment.js";

const Amount = Decimal.clone({ precision: 60 });
const massInMg = new Map([
  ["kg", "1000000"],
  ["g", "1000"],
  ["mg", "1"],
  ["µg", "0.001"],
  ["μg", "0.001"],
  ["ug", "0.001"],
  ["mcg", "0.001"],
]);

function convertAmount(amount: Decimal, from: string, to: string) {
  if (from === to) return amount;
  const source = massInMg.get(from);
  const target = massInMg.get(to);
  return source && target ? amount.times(source).div(target) : null;
}

function calculateAmount(
  input: AssessmentSelection["input"],
  ingredient: AssessmentData["ingredients"][number]
) {
  const { amount, basisQuantity, basisUnit } = ingredient;
  if (
    input.quantity === undefined ||
    !input.unit ||
    !ingredient.amountUnit ||
    amount === null
  ) {
    return null;
  }
  const basis = new Amount(basisQuantity);
  const strength = new Amount(amount);
  if (
    !basis.isFinite() ||
    !basis.gt(0) ||
    !strength.isFinite() ||
    strength.isNegative()
  ) {
    return null;
  }
  const quantity = convertAmount(
    new Amount(input.quantity),
    input.unit,
    basisUnit
  );
  return quantity?.times(strength).div(basis) ?? null;
}

interface Contribution {
  medicationId: string;
  amount: string | null;
  unit: string | null;
}

export function subtotalForUnit(contributions: Contribution[], unit: string) {
  const known = contributions.flatMap(({ amount, unit: source }) => {
    if (amount === null || source === null) return [];
    const value = convertAmount(new Amount(amount), source, unit);
    return value === null ? [] : [value];
  });
  return {
    amount: known.length
      ? known.reduce((subtotal, value) => subtotal.plus(value), new Amount(0))
      : null,
    complete: known.length === contributions.length,
  };
}

export function totalIngredients(selection: AssessmentSelection[]) {
  const groups = new Map<string, Contribution[]>();
  for (const { input, data } of selection) {
    for (const ingredient of data.ingredients) {
      const entries = groups.get(ingredient.whoInn) ?? [];
      entries.push({
        medicationId: input.medicationId,
        amount: calculateAmount(input, ingredient)?.toString() ?? null,
        unit: ingredient.amountUnit,
      });
      groups.set(ingredient.whoInn, entries);
    }
  }

  return Array.from(groups, ([whoInn, entries]) => {
    const knownUnits = entries.flatMap(({ amount, unit }) =>
      amount !== null && unit ? [unit] : []
    );
    const units = [
      ...new Set(
        knownUnits.length
          ? knownUnits
          : entries.flatMap(({ unit }) => (unit ? [unit] : []))
      ),
    ].sort();
    const unit =
      units.length > 1 && units.some((unit) => massInMg.has(unit))
        ? "mg"
        : (units[0] ?? null);
    const subtotal = unit ? subtotalForUnit(entries, unit) : null;
    const knownSubtotal = subtotal?.amount?.toString() ?? null;
    const contributions = entries.map((contribution) => {
      if (contribution.amount === null || !contribution.unit || !unit)
        return contribution;
      const converted = convertAmount(
        new Amount(contribution.amount),
        contribution.unit,
        unit
      );
      return converted === null
        ? contribution
        : { ...contribution, amount: converted.toString(), unit };
    });
    return {
      whoInn,
      amount: subtotal?.complete ? knownSubtotal : null,
      unit,
      knownSubtotal,
      contributions,
    };
  });
}

export type IngredientTotal = ReturnType<typeof totalIngredients>[number];
