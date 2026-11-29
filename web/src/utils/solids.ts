import { daysBetween, localDayKey, type MealSlot } from "@babydiary/shared";
import type { LocalEntry } from "../db/local.ts";

/**
 * Small questions about the solids history that the sheets and the history ask.
 *
 * WHAT COUNTS AS THE SAME FOOD: the name, not the dish's id. Pastinake comes off the list
 * after its week and may well be set up again in spring as a new dish — for "is this
 * new to her?" that is still parsnip, and calling it new a second time would defeat the
 * one reason the question is asked: introducing one new food at a time and watching it
 * for a few days.
 */

export function foodKey(name: string | null | undefined): string {
  return (name ?? "").trim().toLocaleLowerCase();
}

/** The day each food was first given, by name. */
export function firstGivenDays(entries: readonly LocalEntry[], timezone: string): Map<string, string> {
  const first = new Map<string, string>();
  for (const entry of entries) {
    if (entry.type !== "solids") continue;
    const key = foodKey(entry.label);
    const day = localDayKey(entry.startedAt, timezone);
    const known = first.get(key);
    if (!known || day < known) first.set(key, day);
  }
  return first;
}

/** The meals of solids that were the first of their food — "zum ersten Mal" in the history. */
export function firstTimeMealIds(entries: readonly LocalEntry[]): Set<string> {
  const firstByFood = new Map<string, LocalEntry>();
  for (const entry of entries) {
    if (entry.type !== "solids") continue;
    const key = foodKey(entry.label);
    const known = firstByFood.get(key);
    if (!known || entry.startedAt < known.startedAt) firstByFood.set(key, entry);
  }
  return new Set([...firstByFood.values()].map((e) => e.id));
}

export type DishBadge = { kind: "new" } | { kind: "day"; n: number } | null;

/** How long a food counts as being introduced — the "Tag 4" on its chip. */
const INTRODUCTION_DAYS = 14;

/**
 * "new" for a food never given, "Day 4" during its first two weeks, nothing after.
 *
 * The day count is what a week of parsnip needs: nobody has to remember on which day it
 * started, and the step to the next dish shows itself.
 */
export function dishBadge(
  name: string | null,
  firstGiven: Map<string, string>,
  day: string,
): DishBadge {
  const first = firstGiven.get(foodKey(name));
  if (!first || first > day) return { kind: "new" };
  const n = daysBetween(first, day) + 1;
  return n <= INTRODUCTION_DAYS ? { kind: "day", n } : null;
}

/**
 * The dishes for one meal, the likely one first.
 *
 * Matching dishes are those set up for that meal; among them the one given most recently
 * comes first — a week of parsnip is seven days of the same chip in the same place.
 * Dishes for other meals are kept apart rather than hidden: milk rice can be lunch too,
 * and "All dishes" is one tap.
 */
export function dishesForSlot(
  dishes: readonly LocalEntry[],
  entries: readonly LocalEntry[],
  slot: MealSlot,
): { matching: LocalEntry[]; others: LocalEntry[] } {
  const lastGiven = new Map<string, string>();
  for (const entry of entries) {
    if (entry.type !== "solids" || !entry.dishId) continue;
    const known = lastGiven.get(entry.dishId);
    if (!known || entry.startedAt > known) lastGiven.set(entry.dishId, entry.startedAt);
  }

  const byRecentUse = (a: LocalEntry, b: LocalEntry) => {
    const la = lastGiven.get(a.id) ?? "";
    const lb = lastGiven.get(b.id) ?? "";
    if (la !== lb) return lb.localeCompare(la);
    return a.startedAt.localeCompare(b.startedAt);
  };

  const matching = dishes.filter((d) => d.dishSlots?.includes(slot)).sort(byRecentUse);
  const others = dishes.filter((d) => !d.dishSlots?.includes(slot)).sort(byRecentUse);
  return { matching, others };
}

/** The most recent meal of a dish — what its amount is prefilled from. */
export function lastMealOfDish(
  entries: readonly LocalEntry[],
  dish: LocalEntry,
): LocalEntry | undefined {
  let last: LocalEntry | undefined;
  for (const entry of entries) {
    if (entry.type !== "solids") continue;
    if (entry.dishId !== dish.id && foodKey(entry.label) !== foodKey(dish.label)) continue;
    if (!last || entry.startedAt > last.startedAt) last = entry;
  }
  return last;
}
