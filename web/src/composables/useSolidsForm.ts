import { computed, ref } from "vue";
import {
  slotForTime,
  slotStates,
  type Acceptance,
  type MealSlot,
  type SolidsUnit,
} from "@babydiary/shared";
import { useData } from "../stores/data.ts";
import type { LocalEntry } from "../db/local.ts";
import { dishesForSlot, lastMealOfDish } from "../utils/solids.ts";

/**
 * The state of a meal of solids while it is being recorded, and the guesses that make
 * recording it two taps.
 *
 * Shared by both sheets that record one — the quick one on the home screen and the one
 * for adding and correcting entries — because the guesses ARE the feature: which meal it
 * is (from the time and the household's own meal times), which dish (the one given at
 * this meal last time), how much (what that dish was last time). Maintaining them twice
 * is how one sheet ends up guessing differently from the other.
 */

/** Where a dish that has never been given starts: the first spoons of the first week. */
const FIRST_SPOONS = 3;
const MAX_SPOONS = 60;
const PORTION_STEP = 0.25;
const MAX_PORTIONS = 3;

export function useSolidsForm() {
  const data = useData();

  const slot = ref<MealSlot>("midday");
  const dishId = ref<string | null>(null);
  const amount = ref<number | null>(FIRST_SPOONS);
  const unit = ref<SolidsUnit>("spoons");
  const acceptance = ref<Acceptance | null>(null);

  /**
   * Once somebody has set the amount, choosing another dish leaves it alone. Prefilling
   * is what makes recording quick; overwriting a number someone just set because they
   * then corrected the dish would not be.
   */
  let amountTouched = false;
  /** The spoons from before a portion was chosen, so "Spoons" brings them back. */
  let spoonsBefore = FIRST_SPOONS;

  const chosenDish = computed(() => data.dishes.find((d) => d.id === dishId.value) ?? null);

  function lastInSlot(s: MealSlot): LocalEntry | undefined {
    return data.byTimeDesc.find((e) => e.type === "solids" && e.mealSlot === s);
  }

  /**
   * The amount from the last time — of this dish, otherwise of this meal.
   *
   * The dish first: Pastinake on day five is however many spoons it was on day four. The
   * meal second: the first jar of a new dish at lunch starts about where lunch was, not
   * back at three spoons.
   */
  function prefillAmount(dish: LocalEntry | null) {
    if (amountTouched) return;
    const source = (dish ? lastMealOfDish(data.entries, dish) : undefined) ?? lastInSlot(slot.value);
    if (source?.solidsAmount != null && source.solidsUnit) {
      amount.value = source.solidsAmount;
      unit.value = source.solidsUnit;
    } else {
      amount.value = FIRST_SPOONS;
      unit.value = "spoons";
    }
    if (unit.value === "spoons" && amount.value !== null) spoonsBefore = amount.value;
  }

  function chooseDish(id: string) {
    dishId.value = id;
    prefillAmount(chosenDish.value);
  }

  /** The dish that belongs to a meal: what was given there last time, else the likeliest. */
  function likelyDish(s: MealSlot): LocalEntry | null {
    const last = lastInSlot(s);
    const lastDish = data.dishes.find((d) => d.id === last?.dishId);
    if (lastDish) return lastDish;
    return dishesForSlot(data.dishes, data.entries, s).matching[0] ?? null;
  }

  /**
   * Switching the meal takes the dish along only when the current one does not suit the
   * new meal. Milk rice chosen on purpose for lunch stays milk rice.
   */
  function applySlot(s: MealSlot) {
    slot.value = s;
    if (chosenDish.value?.dishSlots?.includes(s)) return;
    const dish = likelyDish(s);
    dishId.value = dish?.id ?? null;
    prefillAmount(dish);
  }

  /** Once the meal is picked by hand, changing the time no longer moves it. */
  let slotTouched = false;

  function chooseSlot(s: MealSlot) {
    slotTouched = true;
    applySlot(s);
  }

  /**
   * The time was changed — the meal follows it, until somebody picked the meal by hand.
   *
   * The case this is for: catching up on lunch in the evening. The sheet opens at eight
   * and guesses the evening meal; setting the time to noon has to make it lunch, or the
   * entry lands in the wrong row of every chart.
   */
  function followTime(at: Date) {
    if (slotTouched) return;
    const guess = slotForTime(at, data.timezone, slotStates(data.entries, data.timezone, at));
    if (guess !== slot.value) applySlot(guess);
  }

  /** A fresh meal at `at`, optionally for a meal the caller already knows. */
  function reset(at: Date, preferredSlot?: MealSlot) {
    amountTouched = false;
    slotTouched = !!preferredSlot;
    acceptance.value = null;
    const states = slotStates(data.entries, data.timezone, at);
    slot.value = preferredSlot ?? slotForTime(at, data.timezone, states);
    const dish = likelyDish(slot.value);
    dishId.value = dish?.id ?? null;
    prefillAmount(dish);
  }

  /** An existing meal, for correcting. Nothing is guessed — it is all already there. */
  function load(entry: LocalEntry) {
    amountTouched = true;
    slotTouched = true;
    slot.value = entry.mealSlot ?? slotForTime(entry.startedAt, data.timezone);
    dishId.value = entry.dishId;
    amount.value = entry.solidsAmount;
    unit.value = entry.solidsUnit ?? "spoons";
    acceptance.value = entry.acceptance;
    if (unit.value === "spoons" && amount.value !== null) spoonsBefore = amount.value;
  }

  /** One step of the stepper: a spoon, or a quarter of a portion. */
  function step(direction: 1 | -1) {
    amountTouched = true;
    const current = amount.value ?? 0;
    if (unit.value === "spoons") {
      amount.value = Math.max(0, Math.min(MAX_SPOONS, current + direction));
      spoonsBefore = amount.value;
    } else {
      amount.value = Math.max(PORTION_STEP, Math.min(MAX_PORTIONS, current + direction * PORTION_STEP));
    }
  }

  function chooseSpoons() {
    amountTouched = true;
    if (unit.value === "spoons") return;
    unit.value = "spoons";
    amount.value = spoonsBefore;
  }

  function setPortion(portions: number) {
    amountTouched = true;
    unit.value = "portions";
    amount.value = portions;
  }

  function toggleAcceptance(value: Acceptance) {
    acceptance.value = acceptance.value === value ? null : value;
  }

  return {
    slot,
    dishId,
    amount,
    unit,
    acceptance,
    chosenDish,
    chooseDish,
    chooseSlot,
    followTime,
    reset,
    load,
    step,
    chooseSpoons,
    setPortion,
    toggleAcceptance,
  };
}

export type SolidsForm = ReturnType<typeof useSolidsForm>;
