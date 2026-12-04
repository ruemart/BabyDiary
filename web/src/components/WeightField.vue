<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { calendarDateLabel, getDisplayLocale } from "@babydiary/shared";
import { isFarFrom, parseWeight } from "../utils/weight.ts";
import { useI18n } from "vue-i18n";

/**
 * A weight, in kilograms or grams — whichever the person types.
 *
 * Stored in grams as an integer, like it always was. What changed is the input: it used
 * to be a number field in grams, and "7,4" became a seven-gram entry in the growth chart.
 * Now "7,4", "7.400" and "7400" all mean the same child (see `parseWeight`), and the
 * line under the field says back what was understood, in the other unit — so a slip is
 * visible before it is saved, not afterwards in the chart.
 *
 * The text typed is kept as typed. Rewriting it into kilograms while somebody is typing
 * "7400" would turn the "740" on the way there into "0,74".
 */
const model = defineModel<number | null | undefined>({ required: true });
const props = defineProps<{
  label: string;
  /** The last weighing before this one, to notice a value that cannot be right. */
  previous?: { grams: number; day: string } | null;
}>();

const { t } = useI18n();

function kgText(grams: number): string {
  return new Intl.NumberFormat(getDisplayLocale(), {
    maximumFractionDigits: 3,
    useGrouping: false,
  }).format(grams / 1000);
}

const text = ref(model.value ? kgText(model.value) : "");

// A value set from outside (the sheet opening on another entry) replaces the text; the
// value this field itself just produced does not.
watch(model, (grams) => {
  if ((parseWeight(text.value)?.grams ?? null) === (grams ?? null)) return;
  text.value = grams ? kgText(grams) : "";
});

function onInput(value: string) {
  text.value = value;
  model.value = parseWeight(value)?.grams ?? null;
}

const parsed = computed(() => parseWeight(text.value));

/** The unit behind the field follows what was typed; kilograms while it is empty. */
const unit = computed(() => (parsed.value?.typedAs === "g" ? "g" : "kg"));

const hint = computed(() => {
  const p = parsed.value;
  if (!p) return { text: t("weight.hint"), warn: false };
  if (isFarFrom(p.grams, props.previous?.grams)) {
    return {
      text: t("weight.farFromLast", {
        weight: `${kgText(props.previous!.grams)} kg`,
        date: calendarDateLabel(props.previous!.day),
      }),
      warn: true,
    };
  }
  return {
    text:
      p.typedAs === "kg"
        ? t("weight.inGrams", { g: p.grams })
        : t("weight.inKg", { kg: kgText(p.grams) }),
    warn: false,
  };
});
</script>

<template>
  <label class="weight">
    <span class="weight__label">{{ label }}</span>
    <span class="weight__group">
      <!-- `text` with inputmode `decimal`, like the length: `number` swallows the comma
           depending on the browser language, and that is how 7,4 became 7. -->
      <input
        :value="text"
        type="text"
        inputmode="decimal"
        autocomplete="off"
        :placeholder="$t('weight.placeholder')"
        @input="onInput(($event.target as HTMLInputElement).value)"
      />
      <span class="weight__unit">{{ unit }}</span>
    </span>
    <span class="weight__hint" :class="{ 'weight__hint--warn': hint.warn }" aria-live="polite">
      {{ hint.text }}
    </span>
  </label>
</template>

<style scoped>
.weight {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.weight__label {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--bm-ink-soft);
}

.weight__group {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.weight__group input {
  width: 100%;
  min-height: 2.875rem;
  padding: 0 0.75rem;
  border: 1px solid var(--bm-hairline);
  border-radius: 0.875rem;
  background: var(--bm-surface);
  color: var(--bm-ink);
  font: inherit;
  /* 16 px: below that, iOS zooms into the field on focus. */
  font-size: 1rem;
}

.weight__unit {
  min-width: 1.4rem;
  color: var(--bm-ink-soft);
  font-size: 0.9rem;
}

.weight__hint {
  font-size: 0.8125rem;
  line-height: 1.4;
  color: var(--bm-ink-soft);
}

.weight__hint--warn {
  color: var(--bm-photo);
  font-weight: 600;
}
</style>
