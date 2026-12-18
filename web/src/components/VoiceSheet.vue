<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { useData } from "../stores/data.ts";
import type { LocalEntry } from "../db/local.ts";
import { uploadMedia } from "../sync.ts";
import { MAX_RECORDING_SECONDS, useVoiceRecorder } from "../composables/useVoiceRecorder.ts";
import { formatRemaining, previewUrl, useSoothe } from "../composables/useSoothe.ts";
import SheetDialog from "./SheetDialog.vue";

/**
 * Recording a voice for soothing, and recording it again.
 *
 * A SETTING, like a medicine or a dish: done once, used every evening after. Which is
 * why it lives behind Settings, and why it is listened to before it is saved — a
 * recording with a cough in it would otherwise be played two hundred times in a row.
 */
const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{ voice?: LocalEntry | null }>();

const data = useData();
const soothe = useSoothe();
const recorder = useVoiceRecorder();

const isEditing = computed(() => !!props.voice);
const name = ref("");
const saving = ref(false);
const uploadFailed = ref(false);

/** Mama and Papa to tap, plus this phone's own name — minus whoever already has one. */
const suggestions = computed(() => {
  const taken = new Set(
    data.voices.filter((v) => v.id !== props.voice?.id).map((v) => v.label?.trim()),
  );
  const own = data.deviceName.trim();
  return [...new Set([own, "Mama", "Papa"].filter(Boolean))].filter((n) => !taken.has(n));
});

watch(open, (isOpen) => {
  stopPreview();
  if (!isOpen) {
    recorder.discard();
    return;
  }
  uploadFailed.value = false;
  name.value = props.voice?.label ?? suggestions.value[0] ?? "";
  recorder.discard();
});

/* ── Listening before saving ──────────────────────────────────────────────── */

/**
 * The preview loops with the pause chosen on this phone, so what is heard here is what
 * will be heard at the cot. Built when the recording is ready rather than on the tap:
 * an iPhone only starts sound straight out of a tap, with nothing awaited in between.
 */
const preview = new Audio();
preview.loop = true;
const previewing = ref(false);
preview.addEventListener("pause", () => (previewing.value = false));
const freshPreview = ref<string | null>(null);

watch(
  () => recorder.result.value,
  async (result) => {
    if (freshPreview.value) URL.revokeObjectURL(freshPreview.value);
    freshPreview.value = null;
    if (!result) return;
    freshPreview.value = previewUrl(await result.blob.arrayBuffer(), result.blob.type, soothe.pauseSeconds.value);
  },
);

function stopPreview() {
  preview.pause();
  previewing.value = false;
}

onUnmounted(() => {
  stopPreview();
  if (freshPreview.value) URL.revokeObjectURL(freshPreview.value);
});

function togglePreview() {
  if (previewing.value) {
    stopPreview();
    return;
  }
  // The new recording if there is one, otherwise the saved one.
  const url = freshPreview.value ?? (props.voice?.mediaId ? soothe.urlFor(props.voice.mediaId) : null);
  if (!url) {
    if (props.voice?.mediaId) void soothe.load(props.voice.mediaId);
    return;
  }
  // Two voices at once is nobody's idea of calm.
  soothe.stop();
  preview.src = url;
  preview.currentTime = 0;
  previewing.value = true;
  preview.play().catch(() => (previewing.value = false));
}

async function record() {
  stopPreview();
  soothe.stop();
  await recorder.start();
}

/* ── Saving ───────────────────────────────────────────────────────────────── */

/** What the recorder area shows: something to listen to, or the button to record. */
const hasRecording = computed(
  () => recorder.phase.value === "done" || (isEditing.value && recorder.phase.value === "idle"),
);
/**
 * Saving needs a recording: a new one, or — when only the name changes — the saved one.
 * A failed attempt to record again leaves the saved recording as it was.
 */
const canSave = computed(() => {
  if (!name.value.trim() || saving.value) return false;
  const phase = recorder.phase.value;
  return phase === "done" || (isEditing.value && (phase === "idle" || phase === "error"));
});

async function save() {
  if (!canSave.value) return;
  stopPreview();
  saving.value = true;
  uploadFailed.value = false;
  try {
    let mediaId = props.voice?.mediaId ?? null;
    const fresh = recorder.result.value;
    if (fresh) {
      const ext = fresh.blob.type.includes("wav") ? "wav" : fresh.blob.type.includes("mp4") ? "m4a" : "webm";
      mediaId = await uploadMedia(fresh.blob, `stimme.${ext}`);
      // Load it on this phone right away; the other one fetches it after the next sync.
      void soothe.load(mediaId);
    }
    if (!mediaId) return;

    if (props.voice) {
      // A new recording moves the date — "aufgenommen am" is the date of the sound.
      await data.update({
        ...props.voice,
        label: name.value.trim(),
        mediaId,
        startedAt: fresh ? new Date().toISOString() : props.voice.startedAt,
      });
    } else {
      await data.add(data.draft("voice", new Date(), { label: name.value.trim(), mediaId }));
    }
    open.value = false;
  } catch {
    uploadFailed.value = true;
  } finally {
    saving.value = false;
  }
}

async function remove() {
  if (!props.voice) return;
  if (soothe.state.voice?.id === props.voice.id) soothe.stop();
  await data.remove(props.voice.id);
  open.value = false;
}

const loopSeconds = computed(() => {
  const seconds = recorder.result.value?.seconds;
  return seconds ? Math.round(seconds) : null;
});
</script>

<template>
  <SheetDialog v-model:open="open" :title="isEditing ? $t('soothe.titleEdit') : $t('soothe.titleNew')">
    <div class="voice">
      <div class="field">
        <span class="field__label">{{ $t("soothe.name") }}</span>
        <div v-if="suggestions.length" class="chips">
          <button
            v-for="suggestion in suggestions"
            :key="suggestion"
            type="button"
            class="chip"
            :class="{ 'chip--active': name === suggestion }"
            @click="name = suggestion"
          >
            {{ suggestion }}
          </button>
        </div>
        <input v-model="name" type="text" maxlength="40" :placeholder="$t('soothe.namePlaceholder')" />
      </div>

      <!-- The recorder. One large control whose meaning follows the phase: record,
           finish, listen. -->
      <div class="recorder" :class="`recorder--${recorder.phase.value}`">
        <template v-if="recorder.phase.value === 'recording'">
          <button class="recorder__main recorder__main--stop" type="button" @click="recorder.stop()">
            <span class="recorder__square" aria-hidden="true" />
            <span>{{ $t("soothe.finish") }}</span>
          </button>
          <p class="recorder__time bm-tabular" role="status">
            {{ $t("soothe.recording") }} · {{ formatRemaining(recorder.seconds.value) }}
          </p>
          <div class="level" aria-hidden="true">
            <span class="level__bar" :style="{ transform: `scaleX(${recorder.level.value})` }" />
          </div>
          <p class="recorder__hint">{{ $t("soothe.maxHint", { n: MAX_RECORDING_SECONDS }) }}</p>
        </template>

        <p v-else-if="recorder.phase.value === 'processing'" class="recorder__time" role="status">
          {{ $t("soothe.processing") }}
        </p>

        <template v-else-if="hasRecording">
          <div class="recorder__row">
            <button class="recorder__listen" type="button" @click="togglePreview">
              <svg v-if="!previewing" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M8 5.5v13l10.5-6.5L8 5.5Z" />
              </svg>
              <svg v-else viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" />
              </svg>
              {{ previewing ? $t("soothe.listenStop") : $t("soothe.listen") }}
            </button>
            <button class="recorder__again" type="button" @click="record">
              {{ $t("soothe.again") }}
            </button>
          </div>
          <p v-if="loopSeconds" class="recorder__hint">{{ $t("soothe.loopLength", { seconds: loopSeconds }) }}</p>
        </template>

        <template v-else>
          <button class="recorder__main" type="button" @click="record">
            <span class="recorder__dot" aria-hidden="true" />
            <span>{{ $t("soothe.record") }}</span>
          </button>
          <p v-if="recorder.error.value" class="recorder__error" role="alert">
            {{ $t(`soothe.error.${recorder.error.value}`) }}
          </p>
          <p class="recorder__hint">{{ $t("soothe.recordHint") }}</p>
        </template>
      </div>

      <p v-if="uploadFailed" class="recorder__error" role="alert">{{ $t("soothe.error.upload") }}</p>

      <button v-if="isEditing" class="remove" type="button" @click="remove">
        {{ $t("soothe.remove") }}
      </button>
      <p v-if="isEditing" class="field__hint">{{ $t("soothe.removeHint") }}</p>
    </div>

    <template #actions>
      <button class="save" type="button" :disabled="!canSave" @click="save">
        {{ saving ? $t("soothe.saving") : isEditing ? $t("soothe.saveEdit") : $t("common.save") }}
      </button>
    </template>
  </SheetDialog>
</template>

<style scoped>
.voice {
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
  margin-bottom: 0.2rem;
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

.chip--active {
  background: var(--bm-soothe);
  border-color: transparent;
  color: #fff;
}

.recorder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.6rem;
  padding: 1.1rem 1rem;
  border-radius: 1.25rem;
  background: var(--bm-surface-sunk);
  text-align: center;
}

.recorder__main {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  min-height: 3.5rem;
  padding: 0 1.5rem;
  border: none;
  border-radius: 62.5rem;
  background: var(--bm-soothe);
  color: #fff;
  font: inherit;
  font-size: 1.05rem;
  font-weight: 600;
  cursor: pointer;
}

.recorder__dot {
  width: 0.9rem;
  height: 0.9rem;
  border-radius: 50%;
  background: currentColor;
}

.recorder__square {
  width: 0.85rem;
  height: 0.85rem;
  border-radius: 0.15rem;
  background: currentColor;
}

/* Recording is the one state that must be unmistakable: the button breathes. */
.recorder__main--stop {
  animation: recording-pulse 1.6s ease-in-out infinite;
}

@keyframes recording-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--bm-soothe) 45%, transparent);
  }
  50% {
    box-shadow: 0 0 0 0.6rem color-mix(in srgb, var(--bm-soothe) 0%, transparent);
  }
}

.recorder__time {
  margin: 0;
  font-weight: 600;
}

.recorder__hint {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.45;
  color: var(--bm-ink-soft);
}

.recorder__error {
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.45;
  font-weight: 600;
  color: var(--bm-photo);
}

.recorder__row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
}

.recorder__listen,
.recorder__again {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  min-height: 2.875rem;
  padding: 0 1.1rem;
  border: 1px solid var(--bm-hairline);
  border-radius: 62.5rem;
  background: var(--bm-surface);
  color: var(--bm-ink);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.recorder__listen svg {
  width: 1.1rem;
  height: 1.1rem;
}

.level {
  width: 100%;
  max-width: 16rem;
  height: 0.5rem;
  border-radius: 62.5rem;
  background: var(--bm-hairline);
  overflow: hidden;
}

.level__bar {
  display: block;
  height: 100%;
  background: var(--bm-soothe);
  transform-origin: left center;
  transition: transform 80ms linear;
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
