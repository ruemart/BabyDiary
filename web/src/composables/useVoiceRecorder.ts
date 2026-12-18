import { onScopeDispose, ref, shallowRef } from "vue";
import { NothingHeardError, prepareRecording, type PreparedVoice } from "../utils/voiceAudio.ts";

/**
 * Recording a voice: microphone on, a level to watch, stop, and a loop ready to listen to.
 *
 * Nothing leaves the phone here. The recording is prepared on the device (see
 * `voiceAudio`) and only uploaded when somebody saves it — after listening to it.
 */

export type RecorderPhase = "idle" | "recording" | "processing" | "done" | "error";
export type RecorderError = "denied" | "nomic" | "silent" | "unsupported" | "failed";

/** Long enough for any mantra, short enough that a forgotten recording stops itself. */
export const MAX_RECORDING_SECONDS = 60;

/** What the phone records natively, best first. WAV is made from it afterwards. */
function pickMimeType(): string | undefined {
  if (typeof MediaRecorder.isTypeSupported !== "function") return undefined;
  return ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((type) =>
    MediaRecorder.isTypeSupported(type),
  );
}

export function useVoiceRecorder() {
  const phase = ref<RecorderPhase>("idle");
  const error = ref<RecorderError | null>(null);
  const seconds = ref(0);
  /** 0…1, for the bar that shows the microphone is hearing something. */
  const level = ref(0);
  const result = shallowRef<PreparedVoice | null>(null);
  /** The prepared loop as a URL, for listening before saving. */
  const url = ref<string | null>(null);

  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let context: AudioContext | null = null;
  let frame = 0;
  let chunks: Blob[] = [];

  function release() {
    cancelAnimationFrame(frame);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    level.value = 0;
  }

  function closeContext() {
    void context?.close().catch(() => {});
    context = null;
  }

  function clearResult() {
    if (url.value) URL.revokeObjectURL(url.value);
    url.value = null;
    result.value = null;
  }

  function fail(reason: RecorderError) {
    release();
    closeContext();
    error.value = reason;
    phase.value = "error";
  }

  async function start() {
    clearResult();
    error.value = null;
    seconds.value = 0;

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      fail("unsupported");
      return;
    }

    // Made and resumed in the tap itself: an iPhone only lets a page start its audio
    // engine from there, and without it the level bar would stay flat.
    context = new AudioContext();
    void context.resume().catch(() => {});

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (cause) {
      const name = cause instanceof DOMException ? cause.name : "";
      fail(name === "NotAllowedError" || name === "SecurityError" ? "denied"
        : name === "NotFoundError" ? "nomic"
        : "failed");
      return;
    }

    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);

    chunks = [];
    const mimeType = pickMimeType();
    recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.start();
    phase.value = "recording";

    const startedAt = performance.now();
    const tick = () => {
      if (phase.value !== "recording") return;
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const s of samples) sum += s * s;
      // A speaking voice sits around 0.05–0.2 RMS; scaled so it fills most of the bar.
      level.value = Math.min(1, Math.sqrt(sum / samples.length) * 5);
      seconds.value = Math.floor((performance.now() - startedAt) / 1000);
      if (seconds.value >= MAX_RECORDING_SECONDS) {
        void stop();
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }

  async function stop() {
    if (phase.value !== "recording" || !recorder) return;
    phase.value = "processing";

    const active = recorder;
    const recording = await new Promise<Blob>((resolve) => {
      active.onstop = () =>
        resolve(new Blob(chunks, { type: active.mimeType || chunks[0]?.type || "" }));
      active.stop();
    });
    recorder = null;
    release();

    try {
      const prepared = await prepareRecording(recording, context!);
      result.value = prepared;
      url.value = URL.createObjectURL(prepared.blob);
      phase.value = "done";
    } catch (cause) {
      fail(cause instanceof NothingHeardError ? "silent" : "failed");
      return;
    }
    closeContext();
  }

  /** Back to the start, throwing away whatever was recorded. */
  function discard() {
    if (recorder && recorder.state !== "inactive") recorder.stop();
    recorder = null;
    release();
    closeContext();
    clearResult();
    error.value = null;
    phase.value = "idle";
  }

  onScopeDispose(discard);

  return { phase, error, seconds, level, result, url, start, stop, discard };
}
