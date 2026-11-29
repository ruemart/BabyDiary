<script setup lang="ts">
import { ref, watch } from "vue";
import type { MealSlot } from "@babydiary/shared";
import { useData } from "../stores/data.ts";
import { useUndo } from "../composables/useUndo.ts";
import { useSolidsForm } from "../composables/useSolidsForm.ts";
import { useLastEntry } from "../composables/useLastEntry.ts";
import { useTickingNow } from "../composables/useTickingNow.ts";
import SheetDialog from "./SheetDialog.vue";
import SolidsFields from "./SolidsFields.vue";
import TimeField from "./TimeField.vue";
import { useI18n } from "vue-i18n";

/**
 * Recording a meal of solids, from the home screen.
 *
 * Meant to be the same two taps as the bottle: open, save. Everything is guessed on
 * opening — the meal from the time of day, the dish from the last time at this meal,
 * the amount from the last time of this dish — and in the week of parsnip every guess
 * is right. What is left to do by hand is what only the person at the high chair knows:
 * how much actually went in, and how it went.
 */
const { t } = useI18n();
const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{
  /** Opened from a particular meal's line on the home screen. */
  meal?: MealSlot | null;
}>();

const data = useData();
const confirmWithUndo = useUndo();
const form = useSolidsForm();

const now = useTickingNow(open);
const lastEntry = useLastEntry(() => "solids", () => now.value);

const at = ref(new Date());
const note = ref("");

watch(open, (isOpen) => {
  if (!isOpen) return;
  at.value = new Date();
  note.value = "";
  form.reset(at.value, props.meal ?? undefined);
});

// A meal recorded afterwards: the meal of the day follows the time chosen.
watch(at, (moment) => form.followTime(moment));

async function save() {
  const dish = form.chosenDish.value;
  if (!dish) return;
  const id = await data.logSolids({
    dish,
    at: at.value,
    slot: form.slot.value,
    amount: form.amount.value,
    unit: form.unit.value,
    acceptance: form.acceptance.value,
    note: note.value.trim() || null,
  });
  open.value = false;
  confirmWithUndo(t("solids.saved", { dish: dish.label }), id);
}
</script>

<template>
  <SheetDialog v-model:open="open" :title="$t('solids.sheetTitle')">
    <div class="solids-sheet">
      <!-- Has the other one just fed her? The same line the bottle sheet starts with. -->
      <p v-if="lastEntry" class="last">
        <span class="last__since">{{ $t("add.lastOne", { since: lastEntry.since }) }}</span>
        <span class="last__detail">{{ lastEntry.detail }}</span>
      </p>

      <SolidsFields :form="form" :at="at" />

      <TimeField v-model="at" />

      <label class="note">
        <span class="note__label">{{ $t("common.noteLabel") }}</span>
        <textarea v-model="note" rows="2" :placeholder="$t('common.notePlaceholder')" />
      </label>
    </div>

    <template #actions>
      <button class="save" type="button" :disabled="!form.chosenDish.value" @click="save">
        {{ $t("common.save") }}
      </button>
    </template>
  </SheetDialog>
</template>

<style scoped>
.solids-sheet {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.last {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.1rem 0.45rem;
  margin: 0;
  font-size: 0.875rem;
}

.last__since {
  font-weight: 600;
}

.last__detail {
  color: var(--bm-ink-soft);
}

.note {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.note__label {
  font-size: 0.8125rem;
  color: var(--bm-ink-soft);
}

.note textarea {
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--bm-hairline);
  border-radius: 0.875rem;
  background: var(--bm-surface);
  color: var(--bm-ink);
  font: inherit;
  font-size: 1rem;
  resize: vertical;
}

.save {
  width: 100%;
  min-height: 3.25rem;
  border: none;
  border-radius: 1.125rem;
  background: var(--bm-solids);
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
