import { computed } from "vue";
import {
  MEAL_SLOTS,
  addDays,
  daysBetween,
  localDayKey,
  mealClusters,
  type DishSource,
  type MealSlot,
} from "@babydiary/shared";
import type { LocalEntry } from "../db/local.ts";
import { foodKey } from "../utils/solids.ts";

/**
 * The numbers behind the solids card on the charts screen.
 *
 * Three questions, each with its own answer below:
 *
 * 1. Which meals are solids now, and since when — and is she eating more? One row per
 *    meal of the day, one bar per day (`rows`).
 * 2. What has she had, and what does she like? (`dishes`) — over the whole history,
 *    because "when did she first have fish" does not care about a thirty-day window.
 * 3. Is the bottle actually being replaced? The milk given straight after the solids,
 *    at the start and now (`topUps`). Of all the numbers here this is the one that says
 *    whether a meal has really been taken over.
 *
 * Spoons and portions are never added together or converted into each other: a spoon of
 * what, out of a jar of what size? A day counts each in its own unit, and the chart
 * draws them differently.
 */

export type SolidsCell = {
  day: string;
  /** Spoons that day at this meal; null when nothing was counted in spoons. */
  spoons: number | null;
  /** Portions that day at this meal; null when nothing was counted in portions. */
  portions: number | null;
  /** The meals behind the bar, for its title. */
  meals: LocalEntry[];
  /** Every meal that day was refused — drawn as an outline, nothing went in. */
  refused: boolean;
};

export type SolidsRow = {
  slot: MealSlot;
  cells: SolidsCell[];
  /** Days in the window with at least one meal. */
  days: number;
  /** The first meal ever at this time of day — the "since" of the row. */
  firstDay: string;
};

export type DishStat = {
  name: string;
  count: number;
  firstDay: string;
  lastDay: string;
  liked: number;
  okay: number;
  refused: number;
  /** Still set up under Settings. */
  onList: boolean;
  source: DishSource | null;
};

export type TopUp = {
  slot: MealSlot;
  /** Average millilitres after the solids in the meal's first week. */
  startMl: number;
  /** Average millilitres after the solids in the last seven days. */
  nowMl: number;
};

export type SolidsStats = {
  rows: SolidsRow[];
  /** The largest number of spoons on any one day — the scale all rows share. */
  maxSpoons: number;
  dishes: DishStat[];
  topUps: TopUp[];
  total: number;
};

/** Before this many days of a meal, "first week" and "last seven days" are the same days. */
const TOP_UP_MIN_DAYS = 10;

export function solidsStats(
  entries: readonly LocalEntry[],
  timezone: string,
  today: string,
  days: number,
): SolidsStats {
  const solids = entries.filter((e) => e.type === "solids" && e.mealSlot);
  const first = addDays(today, -(days - 1));

  /* ── Rows ──────────────────────────────────────────────────────────────── */

  const firstDayOf = new Map<MealSlot, string>();
  const perSlotDay = new Map<MealSlot, Map<string, LocalEntry[]>>();
  for (const meal of solids) {
    const slot = meal.mealSlot!;
    const day = localDayKey(meal.startedAt, timezone);
    const known = firstDayOf.get(slot);
    if (!known || day < known) firstDayOf.set(slot, day);
    if (day < first || day > today) continue;
    const byDay = perSlotDay.get(slot) ?? new Map<string, LocalEntry[]>();
    byDay.set(day, [...(byDay.get(day) ?? []), meal]);
    perSlotDay.set(slot, byDay);
  }

  let maxSpoons = 0;
  const rows: SolidsRow[] = MEAL_SLOTS.filter((slot) => perSlotDay.has(slot)).map((slot) => {
    const byDay = perSlotDay.get(slot)!;
    const cells: SolidsCell[] = [];
    for (let offset = days - 1; offset >= 0; offset--) {
      const day = addDays(today, -offset);
      const meals = (byDay.get(day) ?? []).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
      const sum = (unit: "spoons" | "portions") => {
        const counted = meals.filter((m) => m.solidsUnit === unit && m.solidsAmount !== null);
        return counted.length ? counted.reduce((s, m) => s + m.solidsAmount!, 0) : null;
      };
      const spoons = sum("spoons");
      if (spoons !== null) maxSpoons = Math.max(maxSpoons, spoons);
      cells.push({
        day,
        spoons,
        portions: sum("portions"),
        meals,
        refused: meals.length > 0 && meals.every((m) => m.acceptance === "refused"),
      });
    }
    return {
      slot,
      cells,
      days: cells.filter((c) => c.meals.length > 0).length,
      firstDay: firstDayOf.get(slot)!,
    };
  });

  /* ── Dishes ────────────────────────────────────────────────────────────── */

  const dishesOnList = new Map(
    entries.filter((e) => e.type === "dish").map((d) => [foodKey(d.label), d]),
  );
  const byFood = new Map<string, DishStat>();
  for (const meal of [...solids].sort((a, b) => a.startedAt.localeCompare(b.startedAt))) {
    const key = foodKey(meal.label);
    const day = localDayKey(meal.startedAt, timezone);
    const listed = dishesOnList.get(key);
    const stat = byFood.get(key) ?? {
      name: listed?.label ?? meal.label ?? "",
      count: 0,
      firstDay: day,
      lastDay: day,
      liked: 0,
      okay: 0,
      refused: 0,
      onList: !!listed,
      source: listed?.dishSource ?? null,
    };
    stat.count += 1;
    stat.lastDay = day;
    if (meal.acceptance) stat[meal.acceptance] += 1;
    byFood.set(key, stat);
  }
  const dishes = [...byFood.values()].sort((a, b) => b.lastDay.localeCompare(a.lastDay));

  /* ── Milk after the solids ─────────────────────────────────────────────── */

  const byId = new Map(entries.map((e) => [e.id, e]));
  const afterMeal = new Map<MealSlot, { day: string; ml: number }[]>();
  for (const cluster of mealClusters(entries)) {
    if (cluster.solidsIds.length === 0) continue;
    const slot = byId.get(cluster.solidsIds[0]!)?.mealSlot;
    if (!slot) continue;
    // No bottle after the solids is an answer too: 0 ml, the meal has been taken over.
    const ml = cluster.feedIds.reduce((sum, id) => {
      const feed = byId.get(id);
      return sum + (feed && !feed.spatUp ? (feed.amountMl ?? 0) : 0);
    }, 0);
    afterMeal.set(slot, [...(afterMeal.get(slot) ?? []), { day: localDayKey(cluster.startedAt, timezone), ml }]);
  }

  const topUps: TopUp[] = [];
  for (const slot of MEAL_SLOTS) {
    const meals = afterMeal.get(slot);
    const start = firstDayOf.get(slot);
    if (!meals || !start || daysBetween(start, today) < TOP_UP_MIN_DAYS) continue;
    const firstWeek = meals.filter((m) => daysBetween(start, m.day) < 7);
    const lastWeek = meals.filter((m) => daysBetween(m.day, today) < 7);
    if (firstWeek.length < 2 || lastWeek.length < 2) continue;
    const average = (list: { ml: number }[]) =>
      Math.round(list.reduce((s, m) => s + m.ml, 0) / list.length / 10) * 10;
    const startMl = average(firstWeek);
    // Nothing to tell when there was never a bottle after the solids to begin with.
    if (startMl === 0) continue;
    topUps.push({ slot, startMl, nowMl: average(lastWeek) });
  }

  return { rows, maxSpoons, dishes, topUps, total: solids.length };
}

export function useSolidsStats(
  entries: () => LocalEntry[],
  timezone: () => string,
  days = 30,
) {
  return computed(() =>
    solidsStats(entries(), timezone(), localDayKey(new Date(), timezone()), days),
  );
}
