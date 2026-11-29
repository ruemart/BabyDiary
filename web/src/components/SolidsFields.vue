<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ACCEPTANCES, MEAL_SLOTS, localDayKey, portionGlyph } from "@babydiary/shared";
import { useData } from "../stores/data.ts";
import type { SolidsForm } from "../composables/useSolidsForm.ts";
import { dishBadge, dishesForSlot, firstGivenDays, type DishBadge } from "../utils/solids.ts";
import { useI18n } from "vue-i18n";

/**
 * What a meal of solids is made of: which meal of the day, which dish, how much, and —
 * if anybody wants to say — how it went.
 *
 * Used by both sheets that record solids. The state and the guesses live in
 * `useSolidsForm`; this only shows them, so the two sheets cannot drift apart in what
 * they offer.
 *
 * The order on screen is the order of the decisions at the high chair: the meal is
 * mostly guessed right and rarely touched, the dish is the one real choice, the amount
 * is known only afterwards.
 */
const props = defineProps<{
  form: SolidsForm;
  /** The moment of the meal — "Day 4" counts to THAT day, not to today. */
  at: Date;
  /** The name an existing meal carries, for a dish no longer on the list. */
  fallbackName?: string | null;
}>();

const { t } = useI18n();
const data = useData();

// Unwrapped for the template; the form object itself never changes.
const { slot, dishId, amount, unit, acceptance } = props.form;

const lists = computed(() => dishesForSlot(data.dishes, data.entries, slot.value));

/**
 * The other meals' dishes stay folded away until asked for — except when the chosen dish
 * is one of them, which happens when an existing meal is corrected. A chosen chip that
 * cannot be seen is a choice nobody can check.
 */
const showAll = ref(false);
watch(
  [lists, dishId],
  () => {
    if (lists.value.others.some((d) => d.id === dishId.value)) showAll.value = true;
  },
  { immediate: true },
);

/** A meal whose dish has since been taken off the list: shown under its own name. */
const orphanChip = computed(() =>
  dishId.value && !data.dishes.some((d) => d.id === dishId.value)
    ? (props.fallbackName ?? null)
    : null,
);

const firstGiven = computed(() => firstGivenDays(data.entries, data.timezone));

function badge(name: string | null): DishBadge {
  return dishBadge(name, firstGiven.value, localDayKey(props.at, data.timezone));
}

function badgeText(b: DishBadge): string {
  if (!b) return "";
  return b.kind === "new" ? t("solids.new") : t("solids.dayN", { n: b.n });
}

/** The big number and the word after it: "8 Löffel", "¾ Portion". */
const value = computed(() => {
  const n = amount.value ?? 0;
  if (unit.value === "spoons") return { number: String(n), word: t("solids.spoonsUnit") };
  return {
    number: portionGlyph(n),
    word: n > 1 ? t("solids.portionsUnit") : t("solids.portionUnit"),
  };
});

const PORTIONS = [0.25, 0.5, 0.75, 1];

const ACCEPTANCE_MARKS: Record<(typeof ACCEPTANCES)[number], string> = {
  liked: "😋",
  okay: "😐",
  refused: "🙅",
};
</script>

<template>
  <div class="solids">
    <div class="field">
      <span class="field__label">{{ $t("solids.mealLabel") }}</span>
      <div class="chips">
        <button
          v-for="option in MEAL_SLOTS"
          :key="option"
          type="button"
          class="chip"
          :class="{ 'chip--active': slot === option }"
          @click="form.chooseSlot(option)"
        >
          {{ $t(`solids.slot.${option}`) }}
        </button>
      </div>
    </div>

    <div class="field">
      <span class="field__label">{{ $t("solids.which") }}</span>
      <div v-if="lists.matching.length || orphanChip" class="chips">
        <button
          v-if="orphanChip"
          type="button"
          class="chip chip--dish chip--active"
        >
          {{ orphanChip }}
        </button>
        <button
          v-for="dish in lists.matching"
          :key="dish.id"
          type="button"
          class="chip chip--dish"
          :class="{ 'chip--active': dishId === dish.id }"
          @click="form.chooseDish(dish.id)"
        >
          {{ dish.label }}
          <span v-if="badge(dish.label)" class="chip__badge">{{ badgeText(badge(dish.label)) }}</span>
        </button>
      </div>
      <p v-else class="field__hint">{{ $t("solids.noneForSlot") }}</p>

      <div v-if="showAll && lists.others.length" class="chips chips--others">
        <button
          v-for="dish in lists.others"
          :key="dish.id"
          type="button"
          class="chip chip--dish"
          :class="{ 'chip--active': dishId === dish.id }"
          @click="form.chooseDish(dish.id)"
        >
          {{ dish.label }}
          <span v-if="badge(dish.label)" class="chip__badge">{{ badgeText(badge(dish.label)) }}</span>
        </button>
      </div>
      <button
        v-if="lists.others.length"
        type="button"
        class="more"
        @click="showAll = !showAll"
      >
        {{ showAll ? $t("solids.showFewer") : $t("solids.showAll", { n: lists.others.length }) }}
      </button>
    </div>

    <div class="field">
      <span class="field__label">{{ $t("solids.amount") }}</span>
      <div class="amount">
        <button
          class="amount__step"
          type="button"
          :aria-label="$t('stepper.less', { step: unit === 'spoons' ? 1 : '¼', unit: value.word })"
          @click="form.step(-1)"
        >
          −
        </button>
        <div class="amount__value" role="status" aria-live="polite">
          <span class="bm-tabular">{{ value.number }}</span>
          <span class="amount__unit">{{ value.word }}</span>
        </div>
        <button
          class="amount__step"
          type="button"
          :aria-label="$t('stepper.more', { step: unit === 'spoons' ? 1 : '¼', unit: value.word })"
          @click="form.step(1)"
        >
          +
        </button>
      </div>
      <!-- Spoons while it is being introduced, portions once nobody counts any more.
           One row, so the switch between the two is where the amount already is. -->
      <div class="units">
        <button
          type="button"
          class="chip"
          :class="{ 'chip--active': unit === 'spoons' }"
          @click="form.chooseSpoons()"
        >
          {{ $t("solids.unitSpoons") }}
        </button>
        <button
          v-for="portion in PORTIONS"
          :key="portion"
          type="button"
          class="chip"
          :class="{ 'chip--active': unit === 'portions' && amount === portion }"
          @click="form.setPortion(portion)"
        >
          {{ portion === 1 ? $t("solids.portionFull") : portionGlyph(portion) }}
        </button>
      </div>
    </div>

    <div class="field">
      <span class="field__label">{{ $t("solids.acceptance") }}</span>
      <div class="segmented">
        <button
          v-for="option in ACCEPTANCES"
          :key="option"
          type="button"
          class="segmented__item"
          :class="{ 'segmented__item--active': acceptance === option }"
          :aria-pressed="acceptance === option"
          @click="form.toggleAcceptance(option)"
        >
          <span aria-hidden="true">{{ ACCEPTANCE_MARKS[option] }}</span>
          {{ $t(`solids.acceptanceLabel.${option}`) }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.solids {
  display: flex;
  flex-direction: column;
  gap: 1.125rem;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.field__label {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--bm-ink-soft);
}

.field__hint {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.4;
  color: var(--bm-ink-soft);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.chips--others {
  padding-top: 0.4rem;
  border-top: 1px dashed var(--bm-hairline);
}

.chip {
  min-height: 2.5rem;
  padding: 0 0.85rem;
  border: 1px solid var(--bm-hairline);
  border-radius: 62.5rem;
  background: var(--bm-surface-sunk);
  color: var(--bm-ink);
  font: inherit;
  font-size: 0.9rem;
  cursor: pointer;
}

/* The dish is the one real choice in this sheet, so its chips are the largest. */
.chip--dish {
  min-height: 2.75rem;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-weight: 600;
}

.chip--active {
  background: var(--bm-solids);
  border-color: transparent;
  color: #2a2028;
}

/* "Tag 4" and "neu": a fact about the food, quieter than its name. */
.chip__badge {
  padding: 0.05rem 0.4rem;
  border-radius: 62.5rem;
  background: color-mix(in srgb, currentColor 12%, transparent);
  font-size: 0.7rem;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.more {
  align-self: flex-start;
  padding: 0.2rem 0;
  border: none;
  background: none;
  color: var(--bm-ink-soft);
  font: inherit;
  font-size: 0.8125rem;
  text-decoration: underline;
  cursor: pointer;
}

.amount {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.amount__step {
  width: 3.5rem;
  height: 3.5rem;
  flex: none;
  border: 1px solid var(--bm-hairline);
  border-radius: 50%;
  background: var(--bm-surface-sunk);
  color: var(--bm-ink);
  font-size: 1.75rem;
  line-height: 1;
  cursor: pointer;
  transition: transform 120ms ease;
}

.amount__step:active {
  transform: scale(0.94);
}

.amount__value {
  display: flex;
  align-items: baseline;
  gap: 0.35rem;
  font-family: var(--bm-font-display);
  font-size: 2.75rem;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.amount__unit {
  font-size: 1.15rem;
  color: var(--bm-ink-soft);
}

.units {
  display: grid;
  grid-template-columns: 1.4fr 1fr 1fr 1fr 2fr;
  gap: 0.4rem;
}

.units .chip {
  padding: 0 0.4rem;
}

.segmented {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 0.5rem;
}

.segmented__item {
  min-height: 2.875rem;
  padding: 0 0.3rem;
  border: 1px solid var(--bm-hairline);
  border-radius: 0.875rem;
  background: var(--bm-surface-sunk);
  color: var(--bm-ink);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  cursor: pointer;
}

.segmented__item--active {
  background: var(--bm-solids-soft);
  border-color: var(--bm-solids);
}
</style>
