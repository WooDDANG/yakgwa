import { Decimal } from "decimal.js";
import type { AssessmentSelection } from "../entity/assessment.js";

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

export function convertAmount(amount: Decimal, from: string, to: string) {
  if (from === to) return amount;
  const source = massInMg.get(from);
  const target = massInMg.get(to);
  return source && target ? amount.times(source).div(target) : null;
}

export function totalIngredients(selection: AssessmentSelection[]) {
  const portions = selection.flatMap(({ input, data }) =>
    data.ingredients.map((ingredient) => ({
      ...ingredient,
      medicationId: input.medicationId,
      calculated:
        input.quantity === undefined ||
        !input.unit ||
        !ingredient.amountUnit ||
        ingredient.amount === null ||
        new Amount(ingredient.basisQuantity).lte(0)
          ? null
          : (convertAmount(
              new Amount(input.quantity),
              input.unit,
              ingredient.basisUnit
            )
              ?.times(ingredient.amount)
              .div(ingredient.basisQuantity) ?? null),
    }))
  );

  const groups = new Map<string, typeof portions>();
  for (const portion of portions) {
    const entries = groups.get(portion.whoInn) ?? [];
    entries.push(portion);
    groups.set(portion.whoInn, entries);
  }
  return Array.from(groups, ([whoInn, entries]) => {
    const units = new Set(
      entries.flatMap(({ amountUnit }) => (amountUnit ? [amountUnit] : []))
    );
    const unit =
      units.size <= 1
        ? ([...units][0] ?? null)
        : [...units].every((value) => massInMg.has(value))
          ? "mg"
          : null;
    const contributions = entries.map(
      ({ medicationId, amountUnit, calculated }) => {
        const amount =
          calculated && amountUnit && unit
            ? convertAmount(calculated, amountUnit, unit)
            : null;
        return { medicationId, amount: amount?.toString() ?? null };
      }
    );
    const known = contributions.flatMap(({ amount }) =>
      amount === null ? [] : [amount]
    );
    const knownSubtotal = known.length
      ? known
          .reduce((subtotal, amount) => subtotal.plus(amount), new Amount(0))
          .toString()
      : null;
    return {
      whoInn,
      amount: contributions.every(({ amount }) => amount !== null)
        ? knownSubtotal
        : null,
      unit,
      knownSubtotal,
      contributions,
    };
  });
}

export type IngredientTotal = ReturnType<typeof totalIngredients>[number];
