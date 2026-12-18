<script setup lang="ts">
import { computed } from "vue";
import { formatRemaining, useSoothe } from "../composables/useSoothe.ts";
import { useI18n } from "vue-i18n";

/**
 * A thin bar at the top of every other screen while a voice plays.
 *
 * The sound does not stop when somebody switches to the history to look something up,
 * and a sound with no stop button on the current screen is the kind of thing that makes
 * a person fumble in the dark. The home screen has its own line for it, so the bar is
 * left out there.
 */
const { t } = useI18n();
const soothe = useSoothe();

const status = computed(() => {
  if (soothe.state.phase === "finishing") return t("soothe.finishing");
  const left = soothe.remainingSeconds.value;
  return left === null ? t("soothe.endlessRunning") : t("soothe.remaining", { time: formatRemaining(left) });
});
</script>

<template>
  <div class="bar" role="status">
    <span class="bar__dot" aria-hidden="true" />
    <span class="bar__text">
      <span class="bar__name">{{ $t("soothe.playing", { name: soothe.state.voice?.name }) }}</span>
      <span class="bar__left bm-tabular">{{ status }}</span>
    </span>
    <button class="bar__stop" type="button" @click="soothe.stop()">{{ $t("soothe.stop") }}</button>
  </div>
</template>

<style scoped>
.bar {
  position: sticky;
  /* The body already keeps clear of the status bar; once scrolled, so must this. */
  top: env(safe-area-inset-top);
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.5rem 1rem;
  background: var(--bm-soothe);
  color: #fff;
}

.bar__dot {
  width: 0.55rem;
  height: 0.55rem;
  flex: none;
  border-radius: 50%;
  background: currentColor;
  animation: bar-pulse 2.6s ease-in-out infinite;
}

@keyframes bar-pulse {
  0%,
  100% {
    opacity: 0.4;
  }
  50% {
    opacity: 1;
  }
}

.bar__text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 0.5rem;
}

.bar__name {
  font-weight: 600;
}

.bar__left {
  font-size: 0.8125rem;
  opacity: 0.85;
}

.bar__stop {
  flex: none;
  min-height: 2.25rem;
  padding: 0 0.9rem;
  border: 1px solid rgb(255 255 255 / 45%);
  border-radius: 62.5rem;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 600;
  font-size: 0.875rem;
  cursor: pointer;
}
</style>
