<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useData } from "../stores/data.ts";
import type { LocalEntry } from "../db/local.ts";
import { getDisplayLocale } from "@babydiary/shared";
import { PAUSE_OPTIONS, formatRemaining, useSoothe } from "../composables/useSoothe.ts";
import SheetDialog from "./SheetDialog.vue";
import { useI18n } from "vue-i18n";

/**
 * Playing a recorded voice: who, for how long, play.
 *
 * Meant for one hand and half an eye, at the cot: both choices are remembered on this
 * phone, so the usual case is open, play. While it plays the same sheet changes the
 * voice or the time without stopping — a tap on the other parent's name hands over.
 *
 * The volume is deliberately not here. It is the phone's own buttons, which is where a
 * hand goes anyway, and on an iPhone a page could not set it even if it wanted to.
 */
const { t } = useI18n();
const open = defineModel<boolean>("open", { required: true });

const data = useData();
const soothe = useSoothe();

const TIMER_OPTIONS = [10, 15, 20, 30, null] as const;

const VOICE_KEY = "bd-soothe-voice";
const MINUTES_KEY = "bd-soothe-minutes";

function storedMinutes(): number | null {
  const raw = localStorage.getItem(MINUTES_KEY);
  if (raw === "endless") return null;
  const n = Number(raw);
  return TIMER_OPTIONS.includes(n as (typeof TIMER_OPTIONS)[number]) ? n : 20;
}

const voiceId = ref<string | null>(null);
const minutes = ref<number | null>(20);
const failed = ref<string | null>(null);

const playing = computed(() => soothe.state.phase !== "idle");

watch(open, (isOpen) => {
  if (!isOpen) return;
  failed.value = null;
  soothe.warm(data.voices.map((v) => v.mediaId!).filter(Boolean));
  if (playing.value) {
    voiceId.value = soothe.state.voice?.id ?? null;
    minutes.value = soothe.state.minutes;
    return;
  }
  const stored = localStorage.getItem(VOICE_KEY);
  voiceId.value = data.voices.find((v) => v.id === stored)?.id ?? data.voices[0]?.id ?? null;
  minutes.value = storedMinutes();
});

const chosen = computed(() => data.voices.find((v) => v.id === voiceId.value) ?? null);
const ready = computed(() => !!chosen.value?.mediaId && soothe.isLoaded(chosen.value.mediaId));

function start(voice: LocalEntry) {
  failed.value = null;
  if (!voice.mediaId) return;
  const ok = soothe.play(
    { id: voice.id, name: voice.label ?? "", mediaId: voice.mediaId },
    minutes.value,
    t("soothe.mediaTitle", { name: voice.label }),
  );
  if (!ok) failed.value = t("soothe.notLoaded");
  localStorage.setItem(VOICE_KEY, voice.id);
}

/** Choosing a voice while one plays hands over straight away. */
function chooseVoice(voice: LocalEntry) {
  voiceId.value = voice.id;
  if (playing.value && soothe.state.voice?.id !== voice.id) start(voice);
}

function chooseMinutes(option: number | null) {
  minutes.value = option;
  localStorage.setItem(MINUTES_KEY, option === null ? "endless" : String(option));
  if (playing.value) soothe.setTimer(option);
}

/** "0,5 s" in German, "0.5 s" in English. */
function pauseLabel(seconds: number): string {
  return t("soothe.seconds", { n: new Intl.NumberFormat(getDisplayLocale()).format(seconds) });
}

function play() {
  if (chosen.value) start(chosen.value);
}

// The phone refused to start the sound — usually a tap that came too late after loading.
watch(
  () => soothe.state.error,
  (error) => {
    if (error) failed.value = t("soothe.playFailed");
  },
);

const status = computed(() => {
  if (soothe.state.phase === "finishing") return t("soothe.finishing");
  const left = soothe.remainingSeconds.value;
  return left === null
    ? t("soothe.endlessRunning")
    : t("soothe.remaining", { time: formatRemaining(left) });
});
</script>

<template>
  <SheetDialog v-model:open="open" :title="$t('soothe.sheetTitle')">
    <div class="soothe">
      <div class="field">
        <span class="field__label">{{ $t("soothe.who") }}</span>
        <div class="voices">
          <button
            v-for="voice in data.voices"
            :key="voice.id"
            type="button"
            class="voice"
            :class="{ 'voice--active': voiceId === voice.id }"
            :aria-pressed="voiceId === voice.id"
            @click="chooseVoice(voice)"
          >
            {{ voice.label }}
          </button>
        </div>
      </div>

      <!-- The rhythm: how long the quiet lasts before the voice comes again. Changing it
           while it plays starts the round again with the new pause, timer untouched. -->
      <div class="field">
        <span class="field__label">{{ $t("soothe.pause") }}</span>
        <div class="timer">
          <button
            v-for="option in PAUSE_OPTIONS"
            :key="option"
            type="button"
            class="chip"
            :class="{ 'chip--active': soothe.pauseSeconds.value === option }"
            :aria-pressed="soothe.pauseSeconds.value === option"
            @click="soothe.setPause(option)"
          >
            {{ pauseLabel(option) }}
          </button>
        </div>
      </div>

      <div class="field">
        <span class="field__label">{{ $t("soothe.timer") }}</span>
        <div class="timer">
          <button
            v-for="option in TIMER_OPTIONS"
            :key="option ?? 'endless'"
            type="button"
            class="chip"
            :class="{ 'chip--active': minutes === option }"
            :aria-pressed="minutes === option"
            @click="chooseMinutes(option)"
          >
            {{ option === null ? $t("soothe.endless") : $t("soothe.minutes", { n: option }) }}
          </button>
        </div>
      </div>

      <!-- While it plays: who, and how long is left. The large figure is the one that
           gets looked at across a dark room. -->
      <div v-if="playing" class="now" role="status" aria-live="polite">
        <span class="now__wave" aria-hidden="true"><i /><i /><i /><i /></span>
        <span class="now__name">{{ soothe.state.voice?.name }}</span>
        <span class="now__left bm-tabular">{{ status }}</span>
      </div>

      <p v-if="failed" class="failed" role="alert">{{ failed }}</p>
      <p class="hint">{{ $t("soothe.volumeHint") }}</p>
    </div>

    <template #actions>
      <button v-if="playing" class="action action--stop" type="button" @click="soothe.stop()">
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" />
        </svg>
        {{ $t("soothe.stop") }}
      </button>
      <button v-else class="action" type="button" :disabled="!ready" @click="play">
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M8 5.5v13l10.5-6.5L8 5.5Z" />
        </svg>
        {{ ready || !chosen ? $t("soothe.play") : $t("soothe.loading") }}
      </button>
    </template>
  </SheetDialog>
</template>

<style scoped>
.soothe {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.field__label {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--bm-ink-soft);
}

/* The voices are the main choice: large, side by side. */
.voices {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
  gap: 0.5rem;
}

.voice {
  min-height: 3.5rem;
  border: 1px solid var(--bm-hairline);
  border-radius: 1.125rem;
  background: var(--bm-surface-sunk);
  color: var(--bm-ink);
  font: inherit;
  font-size: 1.1rem;
  font-weight: 600;
  cursor: pointer;
}

.voice--active {
  background: var(--bm-soothe);
  border-color: transparent;
  color: #fff;
}

.timer {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 0.35rem;
}

.chip {
  min-height: 2.75rem;
  padding: 0 0.2rem;
  border: 1px solid var(--bm-hairline);
  border-radius: 62.5rem;
  background: var(--bm-surface-sunk);
  color: var(--bm-ink);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  cursor: pointer;
}

.chip--active {
  background: var(--bm-soothe-soft);
  border-color: var(--bm-soothe);
}

.now {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.2rem;
  padding: 1rem;
  border-radius: 1.25rem;
  background: var(--bm-soothe-soft);
}

.now__name {
  font-family: var(--bm-font-display);
  font-size: 1.5rem;
  font-weight: 600;
}

.now__left {
  font-size: 1.05rem;
  color: var(--bm-ink-soft);
}

/* Four bars that sway: playing, at a glance, without reading. */
.now__wave {
  display: flex;
  align-items: flex-end;
  gap: 0.2rem;
  height: 1.1rem;
}

.now__wave i {
  width: 0.22rem;
  height: 100%;
  border-radius: 1rem;
  background: var(--bm-soothe);
  transform-origin: bottom;
  animation: sway 1.4s ease-in-out infinite;
}

.now__wave i:nth-child(2) {
  animation-delay: 0.2s;
}
.now__wave i:nth-child(3) {
  animation-delay: 0.4s;
}
.now__wave i:nth-child(4) {
  animation-delay: 0.6s;
}

@keyframes sway {
  0%,
  100% {
    transform: scaleY(0.35);
  }
  50% {
    transform: scaleY(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .now__wave i {
    animation: none;
    transform: scaleY(0.7);
  }
}

.failed {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--bm-photo);
}

.hint {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.4;
  color: var(--bm-ink-soft);
  text-align: center;
}

.action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  width: 100%;
  min-height: 3.5rem;
  border: none;
  border-radius: 1.125rem;
  background: var(--bm-soothe);
  color: #fff;
  font: inherit;
  font-size: 1.1rem;
  font-weight: 600;
  cursor: pointer;
}

.action svg {
  width: 1.3rem;
  height: 1.3rem;
}

.action--stop {
  background: var(--bm-surface-sunk);
  color: var(--bm-ink);
  border: 1px solid var(--bm-hairline);
}

.action:disabled {
  opacity: 0.55;
}
</style>
