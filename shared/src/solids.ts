import { type EntryType, type MealSlot, type SolidsUnit } from "./schema.ts";
import { daysBetween, localDayKey, minutesIntoLocalDay } from "./time.ts";
import type { RhythmEvent } from "./rhythm.ts";

/**
 * Solids: which meal of the day is which, which ones are already being replaced, and
 * whether the next one coming up is a meal of solids rather than a bottle.
 *
 * In `shared` for the reason the rhythm is: the server decides what the reminder says
 * ("midday meal would be due" or "a bottle would be due"), and the home screen shows the
 * same thing under the bottle. Two answers to that question would be worse than none.
 *
 * NOTHING HERE IS CONFIGURED. Which meals are being replaced is read off what the
 * household actually does: the first midday meal of solids makes midday a solids meal,
 * the first one in the evening does the same for the evening. A meal skipped for a few
 * days — a cold, a trip — quietly stops counting, rather than turning into a reminder
 * nobody asked for. The feeding plan's order (midday, evening, afternoon, breakfast)
 * lives in the frontend and only ever suggests.
 */

/* ── Meals: a bottle and the solids around it are one meal ─────────────────── */

/**
 * How far apart solids and a bottle may be and still count as the same meal.
 *
 * In the first weeks the bottle comes straight after the spoon — a few spoons of
 * parsnip are not a meal yet. Counted as two events, that pair would put a twenty-minute
 * gap into the rhythm and every estimate after it would come out early.
 */
export const MEAL_MERGE_MINUTES = 45;

export type MealLike = { id: string; type: EntryType; startedAt: string };

export type MealCluster = {
  /** The first entry of the meal. Stable when a bottle is added afterwards — the
   *  reminder remembers it to avoid reminding twice. */
  id: string;
  startedAt: string;
  feedIds: string[];
  solidsIds: string[];
};

/**
 * Bottles and solids, with the ones that belong to the same meal put together.
 *
 * Only solids pull things together. Two bottles forty minutes apart stay two events, as
 * they always were — that is the rhythm's own business, and changing it here would
 * change every estimate made before solids existed.
 */
export function mealClusters(entries: readonly MealLike[]): MealCluster[] {
  const meals = entries
    .filter((e) => e.type === "feed" || e.type === "solids")
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  const clusters: MealCluster[] = [];
  for (const meal of meals) {
    const current = clusters[clusters.length - 1];
    const close =
      current &&
      Date.parse(meal.startedAt) - Date.parse(current.startedAt) <= MEAL_MERGE_MINUTES * 60_000;
    if (current && close && (meal.type === "solids" || current.solidsIds.length > 0)) {
      (meal.type === "solids" ? current.solidsIds : current.feedIds).push(meal.id);
      continue;
    }
    clusters.push({
      id: meal.id,
      startedAt: meal.startedAt,
      feedIds: meal.type === "feed" ? [meal.id] : [],
      solidsIds: meal.type === "solids" ? [meal.id] : [],
    });
  }
  return clusters;
}

/**
 * What the rhythm is measured on, once solids exist: meals, not bottles.
 *
 * When the midday bottle is replaced by a bowl, a rhythm of bottles alone sees a six-hour
 * gap at lunchtime, expects the next bottle far too late and tells the parents it has
 * been unusually long since she drank.
 */
export function mealEvents(entries: readonly MealLike[]): RhythmEvent[] {
  return mealClusters(entries).map((c) => ({ id: c.id, startedAt: c.startedAt }));
}

/**
 * The bottles given straight after solids.
 *
 * They are real and count towards the day's millilitres. What they must not do is drag
 * the suggested bottle size down: 60 ml after the parsnip says nothing about how much
 * the next bottle on its own should be.
 */
export function topUpFeedIds(entries: readonly MealLike[]): Set<string> {
  const ids = new Set<string>();
  for (const cluster of mealClusters(entries)) {
    if (cluster.solidsIds.length === 0) continue;
    for (const id of cluster.feedIds) ids.add(id);
  }
  return ids;
}

/* ── Meals of the day ──────────────────────────────────────────────────────── */

const HOUR = 60;

/**
 * Where each meal of the day sits, in minutes after local midnight, before the household
 * has shown its own times.
 *
 * Nothing between nine in the evening and five in the morning: a night feed is never a
 * meal of solids, and calling a bottle at three a.m. "breakfast" would make the reminder
 * say so.
 */
export const SLOT_WINDOWS: Record<MealSlot, { from: number; to: number }> = {
  morning: { from: 5 * HOUR, to: 10 * HOUR },
  midday: { from: 10 * HOUR, to: 14 * HOUR },
  afternoon: { from: 14 * HOUR, to: 17 * HOUR },
  evening: { from: 17 * HOUR, to: 21 * HOUR },
};

/** How many days a meal of solids may be skipped before it stops counting. */
export const ACTIVE_GRACE_DAYS = 3;

/** How far back the household's own time for a meal is learned from. */
const LEARN_DAYS = 14;
/** Around the learned time, how far a bottle may be and still be "that meal". */
const LEARNED_HALF_WINDOW = 90;

export type SolidsLike = MealLike & {
  mealSlot: MealSlot | null;
  label: string | null;
  dishId: string | null;
  solidsAmount: number | null;
  solidsUnit: SolidsUnit | null;
};

export type SlotState = {
  slot: MealSlot;
  /** The first meal of solids ever given at this time of day. */
  firstDay: string;
  lastDay: string;
  /** The most recent meal in this slot — what the reminder and the sheet repeat. */
  last: SolidsLike;
  /** The household's own time for this meal, once there are two to learn it from. */
  typicalMinutes: number | null;
  /** Still being given — see `ACTIVE_GRACE_DAYS`. */
  active: boolean;
  /** The meals in this slot on the day asked about. */
  onDay: SolidsLike[];
};

function isSolids(entry: MealLike): entry is SolidsLike {
  return entry.type === "solids" && (entry as SolidsLike).mealSlot != null;
}

/**
 * Every meal of the day that has ever had solids, and where it stands on the day of `at`.
 *
 * A slot missing from the map has never had any. One that is there but not `active` had
 * them once and has not for a few days.
 */
export function slotStates(
  entries: readonly MealLike[],
  timezone: string,
  at: Date | number,
): Map<MealSlot, SlotState> {
  const day = localDayKey(new Date(at), timezone);
  const bySlot = new Map<MealSlot, SolidsLike[]>();
  for (const entry of entries) {
    if (!isSolids(entry)) continue;
    // Meals recorded for a later day than the one asked about do not exist yet.
    if (localDayKey(entry.startedAt, timezone) > day) continue;
    const list = bySlot.get(entry.mealSlot!) ?? [];
    list.push(entry);
    bySlot.set(entry.mealSlot!, list);
  }

  const states = new Map<MealSlot, SlotState>();
  for (const [slot, meals] of bySlot) {
    meals.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    const last = meals[meals.length - 1]!;
    const lastDay = localDayKey(last.startedAt, timezone);

    const recentTimes = meals
      .filter((m) => daysBetween(localDayKey(m.startedAt, timezone), day) < LEARN_DAYS)
      .map((m) => minutesIntoLocalDay(m.startedAt, timezone))
      .sort((a, b) => a - b);

    states.set(slot, {
      slot,
      firstDay: localDayKey(meals[0]!.startedAt, timezone),
      lastDay,
      last,
      typicalMinutes:
        recentTimes.length >= 2 ? recentTimes[Math.floor(recentTimes.length / 2)]! : null,
      active: daysBetween(lastDay, day) <= ACTIVE_GRACE_DAYS,
      onDay: meals.filter((m) => localDayKey(m.startedAt, timezone) === day),
    });
  }
  return states;
}

/**
 * The span of the day that counts as this meal.
 *
 * The household's own time wins once there is one: if lunch is at half past twelve, a
 * bottle due at twenty to eleven is the one BEFORE lunch, and announcing the midday meal
 * for it would send someone to the kitchen an hour and a half early.
 */
export function slotWindow(slot: MealSlot, state?: SlotState | null): { from: number; to: number } {
  if (state?.typicalMinutes != null) {
    return {
      from: state.typicalMinutes - LEARNED_HALF_WINDOW,
      to: state.typicalMinutes + LEARNED_HALF_WINDOW,
    };
  }
  return SLOT_WINDOWS[slot];
}

function centre(window: { from: number; to: number }): number {
  return (window.from + window.to) / 2;
}

/**
 * Which meal of the day a moment most likely is — the preselection in the sheet.
 *
 * A meal the household is already giving pulls the moment towards itself: lunch at a
 * quarter past two is still lunch when lunch is what they have been giving at two.
 * Otherwise the plain time of day decides, and every hour of the day lands somewhere —
 * this is a guess for a form, and the form can be corrected with one tap.
 */
export function slotForTime(
  at: Date | string,
  timezone: string,
  states?: Map<MealSlot, SlotState>,
): MealSlot {
  const minutes = minutesIntoLocalDay(at, timezone);

  let best: { slot: MealSlot; distance: number } | null = null;
  for (const state of states?.values() ?? []) {
    if (!state.active || state.typicalMinutes === null) continue;
    const distance = Math.abs(minutes - state.typicalMinutes);
    if (distance <= 2 * HOUR && (!best || distance < best.distance)) {
      best = { slot: state.slot, distance };
    }
  }
  if (best) return best.slot;

  if (minutes < SLOT_WINDOWS.midday.from) return "morning";
  if (minutes < SLOT_WINDOWS.afternoon.from) return "midday";
  if (minutes < SLOT_WINDOWS.evening.from) return "afternoon";
  return "evening";
}

export type SolidsDue = {
  slot: MealSlot;
  /** What was given at this meal last time — the dish to reach for. */
  dishName: string | null;
  amount: number | null;
  unit: SolidsUnit | null;
};

/**
 * Is the meal expected at `at` one of solids that has not been given yet that day?
 *
 * This is what turns "a bottle would be due" into "the midday meal would be due". It
 * asks three things: does `at` fall into a meal the household is currently giving solids
 * for, has that meal not happened yet that day, and — implicitly — is there any such
 * meal at all. A single no and the answer is null, and the reminder stays the bottle
 * reminder it always was.
 */
export function solidsDueAt(
  entries: readonly MealLike[],
  timezone: string,
  at: number,
): SolidsDue | null {
  const states = slotStates(entries, timezone, at);
  const minutes = minutesIntoLocalDay(new Date(at), timezone);

  let match: { state: SlotState; distance: number } | null = null;
  for (const state of states.values()) {
    if (!state.active) continue;
    const window = slotWindow(state.slot, state);
    if (minutes < window.from || minutes > window.to) continue;
    const distance = Math.abs(minutes - centre(window));
    if (!match || distance < match.distance) match = { state, distance };
  }
  if (!match || match.state.onDay.length > 0) return null;

  const last = match.state.last;
  return {
    slot: match.state.slot,
    dishName: last.label,
    amount: last.solidsAmount,
    unit: last.solidsUnit,
  };
}

/**
 * "¾", "1½", "2" — a portion count the way people write it.
 *
 * Only the glyph, no words: the words belong to the language files (and, for the
 * reminder, to the server's few sentences).
 */
export function portionGlyph(value: number): string {
  const whole = Math.floor(value);
  const rest = Math.round((value - whole) * 4) / 4;
  const glyph = rest === 0.25 ? "¼" : rest === 0.5 ? "½" : rest === 0.75 ? "¾" : "";
  if (glyph && Math.abs(value - whole - rest) < 0.01) return whole > 0 ? `${whole}${glyph}` : glyph;
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 100) / 100);
}
