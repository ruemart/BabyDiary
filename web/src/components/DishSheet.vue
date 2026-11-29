<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { DISH_SOURCES, MEAL_SLOTS, type DishSource, type MealSlot } from "@babydiary/shared";
import { useData } from "../stores/data.ts";
import type { LocalEntry } from "../db/local.ts";
import { DISH_SUGGESTIONS } from "../data/solidsPlan.ts";
import { foodKey } from "../utils/solids.ts";
import SheetDialog from "./SheetDialog.vue";
import { useI18n } from "vue-i18n";

/**
 * Setting up a dish: its name, the meals of the day it suits, and whether it is cooked
 * at home or bought.
 *
 * A SETTING, like a medicine — set up once, read at every meal afterwards — which is why
 * it lives behind Settings rather than behind the plus button. Stored as an entry
 * (`dish`) so both phones agree on the list without any plumbing of their own.
 *
 * The meals of the day are what makes the solids sheet quick: at lunchtime it offers the
 * lunch dishes first. Several are allowed, because milk rice is an evening meal in the
 * plan and a perfectly good lunch on a Sunday.
 */
const { t } = useI18n();

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{ dish?: LocalEntry | null }>();

const data = useData();

const isEditing = computed(() => !!props.dish);

const name = ref("");
const slots = ref<MealSlot[]>(["midday"]);
const source = ref<DishSource>("homemade");

watch(open, (isOpen) => {
  if (!isOpen) return;
  const dish = props.dish;
  name.value = dish?.label ?? "";
  slots.value = dish?.dishSlots?.length ? [...dish.dishSlots] : ["midday"];
  source.value = dish?.dishSource ?? "homemade";
});

function toggleSlot(slot: MealSlot) {
  slots.value = slots.value.includes(slot)
    ? slots.value.filter((s) => s !== slot)
    : MEAL_SLOTS.filter((s) => s === slot || slots.value.includes(s));
}

/**
 * Suggestions only when setting a dish up, and only the ones not already on the list.
 * Tapping one fills in the form — the household still saves it, so the list stays theirs.
 */
const suggestions = computed(() => {
  if (isEditing.value) return [];
  const taken = new Set(data.dishes.map((d) => foodKey(d.label)));
  return DISH_SUGGESTIONS.map((s) => ({ ...s, name: t(`solids.suggestion.${s.key}`) })).filter(
    (s) => !taken.has(foodKey(s.name)),
  );
});

function applySuggestion(suggestion: { name: string; slots: MealSlot[] }) {
  name.value = suggestion.name;
  slots.value = [...suggestion.slots];
}

const canSave = computed(() => name.value.trim().length > 0 && slots.value.length > 0);

async function save() {
  if (!canSave.value) return;
  const fields = {
    label: name.value.trim(),
    dishSlots: [...slots.value],
    dishSource: source.value,
  };
  if (props.dish) {
    // Edited in place: a renamed dish is a correction. The meals already given keep the
    // name they were given under — that is what they record.
    await data.update({ ...props.dish, ...fields });
  } else {
    await data.add(data.draft("dish", new Date(), fields));
  }
  open.value = false;
}

async function remove() {
  if (!props.dish) return;
  await data.remove(props.dish.id);
  open.value = false;
}
</script>

<template>
  <SheetDialog v-model:open="open" :title="isEditing ? $t('solids.titleEdit') : $t('solids.titleNew')">
    <div class="dish">
      <div v-if="suggestions.length" class="field">
        <span class="field__label">{{ $t("solids.suggestions") }}</span>
        <div class="chips">
          <button
            v-for="suggestion in suggestions"
            :key="suggestion.key"
            type="button"
            class="chip chip--quiet"
            :class="{ 'chip--active': name === suggestion.name }"
            @click="applySuggestion(suggestion)"
          >
            {{ suggestion.name }}
          </button>
        </div>
      </div>

      <label class="field">
        <span class="field__label">{{ $t("solids.name") }}</span>
        <input v-model="name" type="text" :placeholder="$t('solids.namePlaceholder')" />
      </label>

      <div class="field">
        <span class="field__label">{{ $t("solids.slots") }}</span>
        <div class="chips">
          <button
            v-for="slot in MEAL_SLOTS"
            :key="slot"
            type="button"
            class="chip"
            :class="{ 'chip--active': slots.includes(slot) }"
            :aria-pressed="slots.includes(slot)"
            @click="toggleSlot(slot)"
          >
            {{ $t(`solids.slot.${slot}`) }}
          </button>
        </div>
        <p class="field__hint">{{ $t("solids.slotsHint") }}</p>
      </div>

      <div class="field">
        <span class="field__label">{{ $t("solids.source") }}</span>
        <div class="segmented">
          <button
            v-for="option in DISH_SOURCES"
            :key="option"
            type="button"
            class="segmented__item"
            :class="{ 'segmented__item--active': source === option }"
            @click="source = option"
          >
            {{ $t(`solids.sourceLabel.${option}`) }}
          </button>
        </div>
      </div>

      <!-- Removing is not deleting: the meals given stay in the history under the name
           they had. Only the dish stops being offered. -->
      <button v-if="isEditing" class="remove" type="button" @click="remove">
        {{ $t("solids.remove") }}
      </button>
      <p v-if="isEditing" class="field__hint">{{ $t("solids.removeHint") }}</p>
    </div>

    <template #actions>
      <button class="save" type="button" :disabled="!canSave" @click="save">
        {{ isEditing ? $t("solids.saveEdit") : $t("common.save") }}
      </button>
    </template>
  </SheetDialog>
</template>

<style scoped>
.dish {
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

.field input {
  width: 100%;
  min-height: 2.875rem;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--bm-hairline);
  border-radius: 0.875rem;
  background: var(--bm-surface);
  color: var(--bm-ink);
  font: inherit;
  font-size: 1rem;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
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
  font-weight: 600;
  cursor: pointer;
}

/* Suggestions are an offer, not a setting: lighter than the chips that hold a choice. */
.chip--quiet {
  min-height: 2.25rem;
  font-weight: 500;
  background: transparent;
}

.chip--active {
  background: var(--bm-solids);
  border-color: transparent;
  color: #2a2028;
}

.segmented {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 0.35rem;
}

.segmented__item {
  min-height: 2.875rem;
  border: 1px solid var(--bm-hairline);
  border-radius: 0.875rem;
  background: var(--bm-surface-sunk);
  color: var(--bm-ink);
  font: inherit;
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
}

.segmented__item--active {
  background: var(--bm-solids);
  border-color: transparent;
  color: #2a2028;
}

.remove {
  min-height: 3rem;
  border: 1px solid color-mix(in srgb, var(--bm-photo) 50%, transparent);
  border-radius: 1.125rem;
  background: transparent;
  color: var(--bm-photo);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.save {
  width: 100%;
  min-height: 3.25rem;
  border: none;
  border-radius: 1.125rem;
  background: var(--bm-feed);
  color: #2a2028;
  font: inherit;
  font-size: 1.05rem;
  font-weight: 600;
  cursor: pointer;
}

.save:disabled {
  opacity: 0.5;
}
</style>
