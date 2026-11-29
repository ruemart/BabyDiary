import {
  addMonths,
  daysBetween,
  type MealSlot,
  type SlotState,
} from "@babydiary/shared";

/**
 * The order in which solids replace the milk meals — as a suggestion, never as a rule.
 *
 * Source: the feeding plan of the German network Gesund ins Leben ("Ernährungsplan für
 * das 1. Lebensjahr"). Solids start at the earliest with the beginning of the 5th month
 * and at the latest with the beginning of the 7th, midday first. About a month later the
 * evening meal follows (months 6–8), again about a month later the afternoon (months
 * 7–9), and from around the 10th month bread meals take over breakfast.
 *
 * WHY ONLY A HINT: the app reads which meals are being replaced off what the household
 * actually records (see `shared/solids`). The plan only adds one quiet sentence once a
 * meal has been going for about a month and the child is old enough for the next one.
 * It never reminds, never counts a meal as missing, and has nothing to say before the
 * first spoon — by then the parents have already decided to start.
 *
 * Per country, like the check-ups: only Germany has a plan here. Austria and Switzerland
 * have their own recommendations and are deliberately not approximated by the German
 * one; without a plan the app simply says nothing about the order.
 */

export type PlanStep = {
  slot: MealSlot;
  /** Completed months of life from which this step is recommended. */
  fromMonth: number;
  /** How long the previous meal should have been going first. */
  afterPreviousDays: number;
};

export const SOLIDS_PLANS: Record<string, PlanStep[]> = {
  de: [
    // Beginning of the 5th month = 4 completed months.
    { slot: "midday", fromMonth: 4, afterPreviousDays: 0 },
    { slot: "evening", fromMonth: 5, afterPreviousDays: 28 },
    { slot: "afternoon", fromMonth: 6, afterPreviousDays: 28 },
    // "From around the 10th month": bread meals, breakfast first.
    { slot: "morning", fromMonth: 9, afterPreviousDays: 28 },
  ],
};

export type NextPlanStep = {
  /** The meal the plan would add now. */
  slot: MealSlot;
  /** The meal before it in the plan, and how many whole weeks it has been going. */
  previous: MealSlot;
  weeks: number;
};

/**
 * The next meal the plan would add — or null when there is nothing to say.
 *
 * Null in every case where a sentence would be noise: no plan for this country, no
 * solids yet, every meal already started, the previous meal not started (the household
 * is going its own way, and that is theirs to decide), not yet a month in, or the child
 * not yet old enough.
 */
export function nextPlanStep(
  region: string | undefined,
  birthDate: string | undefined,
  states: Map<MealSlot, SlotState>,
  today: string,
): NextPlanStep | null {
  const plan = region ? SOLIDS_PLANS[region] : undefined;
  if (!plan || !birthDate || states.size === 0) return null;

  const index = plan.findIndex((step) => !states.has(step.slot));
  if (index <= 0) return null;

  const step = plan[index]!;
  const previous = states.get(plan[index - 1]!.slot);
  if (!previous?.active) return null;

  const days = daysBetween(previous.firstDay, today);
  if (days < step.afterPreviousDays) return null;
  if (addMonths(birthDate, step.fromMonth) > today) return null;

  return { slot: step.slot, previous: previous.slot, weeks: Math.floor(days / 7) };
}

/**
 * Dishes to tap instead of type, when one is set up.
 *
 * The list stays the household's: nothing here is added by itself, and a suggestion only
 * fills in the form. The names come from the language files; the meals of the day are
 * the plan's.
 */
export const DISH_SUGGESTIONS: { key: string; slots: MealSlot[] }[] = [
  { key: "parsnip", slots: ["midday"] },
  { key: "carrot", slots: ["midday"] },
  { key: "pumpkin", slots: ["midday"] },
  { key: "vegPotato", slots: ["midday"] },
  { key: "vegPotatoMeat", slots: ["midday"] },
  { key: "vegPotatoFish", slots: ["midday"] },
  { key: "vegPotatoGrain", slots: ["midday"] },
  { key: "milkGrain", slots: ["evening"] },
  { key: "milkRice", slots: ["evening"] },
  { key: "grainFruit", slots: ["afternoon"] },
  { key: "bread", slots: ["morning", "evening"] },
];
