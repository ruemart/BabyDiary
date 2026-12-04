/**
 * A weight as people actually type it: "7,4", "7.4", "7400" or "7.400" — all the same
 * child.
 *
 * The field used to take grams only, as a number input. Somebody who thinks in kilograms
 * typed 7,4, the number input rounded it to 7, and the chart got a seven-gram baby. The
 * unit was a storage decision leaking into the form — the same mistake the length field
 * made with millimetres before it took centimetres.
 *
 * THE RULE: below 100 the number is kilograms, from 100 on it is grams. No child weighs
 * a hundred kilograms and none weighs under a hundred grams, so the two ranges cannot be
 * confused. The rule also absorbs the German thousands point: "7.400" read as kilograms
 * is 7.4 kg, which is exactly the 7400 g it meant.
 */

export const KG_BELOW = 100;

export type ParsedWeight = { grams: number; typedAs: "kg" | "g" };

export function parseWeight(text: string): ParsedWeight | null {
  const trimmed = text.trim().replace(/\s/g, "");
  if (!trimmed) return null;
  const value = Number(trimmed.replace(",", "."));
  if (!Number.isFinite(value) || value <= 0) return null;
  if (value < KG_BELOW) return { grams: Math.round(value * 1000), typedAs: "kg" };
  return { grams: Math.round(value), typedAs: "g" };
}

/**
 * How far a new weight may be from the last one before the form asks whether it is
 * right. A quarter is far more than any real change between two weighings a few weeks
 * apart, and far less than a slipped unit or a missing digit.
 */
export const IMPLAUSIBLE_CHANGE = 0.25;

export function isFarFrom(grams: number, previousGrams: number | null | undefined): boolean {
  if (!previousGrams) return false;
  return Math.abs(grams - previousGrams) / previousGrams > IMPLAUSIBLE_CHANGE;
}
