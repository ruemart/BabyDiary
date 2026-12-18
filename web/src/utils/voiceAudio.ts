/**
 * Turning a raw recording into something that loops for half an hour.
 *
 * A recording made with a tap to start and a tap to stop is not a loop yet. It starts
 * with the half second it took to put the phone down and ends with the rustle of picking
 * it up again — played back to back, that is a click and a breath of room noise between
 * every "ganz ruhig". So the voice is found and the edges are cut, leaving a short, even
 * margin on both sides. Pauses INSIDE the recording stay: whoever says it three times in
 * a row has a rhythm, and that rhythm is the point.
 *
 * The pause BETWEEN the repetitions is not part of the stored recording. It is chosen
 * when playing (`withPause`), because the right one depends on the evening.
 *
 * Both voices are brought to the same peak level, so switching from one parent to the
 * other does not suddenly make the room louder.
 *
 * Everything here is plain arithmetic on samples, so it can be tested without a
 * microphone. The parts that need the browser's audio engine are at the bottom.
 */

/** Analysis window. Long enough to smooth over the gaps between syllables. */
const FRAME_SECONDS = 0.02;
/**
 * Kept before the first sound and after the last, so no consonant is clipped and the
 * voice does not stop as if cut. Every clip carries this margin on both sides; the pause
 * chosen at playback counts it in.
 */
export const EDGE_SECONDS = 0.2;
/** Short fades at the cut edges: a cut through a waveform is heard as a click. */
const FADE_SECONDS = 0.015;
/** The level a recording is brought to — a little below full scale. */
const TARGET_PEAK = 0.89;
/** A very quiet recording is lifted, but not without limit: that only lifts the hiss. */
const MAX_GAIN = 10;
/** Below this, nothing was said — or the microphone was never on. */
const MIN_VOICE_RMS = 0.01;

export const OUTPUT_SAMPLE_RATE = 24_000;

export function mixToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]!;
  const length = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(length);
  for (const channel of channels) {
    for (let i = 0; i < length; i++) out[i]! += channel[i]! / channels.length;
  }
  return out;
}

function frameLevels(samples: Float32Array, frame: number): number[] {
  const levels: number[] = [];
  for (let start = 0; start < samples.length; start += frame) {
    const end = Math.min(samples.length, start + frame);
    let sum = 0;
    for (let i = start; i < end; i++) sum += samples[i]! * samples[i]!;
    levels.push(Math.sqrt(sum / Math.max(1, end - start)));
  }
  return levels;
}

/**
 * Where the voice is: the first and last sample of anything clearly above the room.
 *
 * "Clearly above" is measured against the recording itself — the quietest stretch is
 * the room, the loudest is the voice — so a quiet bedroom and a humming kitchen both
 * work without a setting. Null when there is no voice at all.
 */
export function voiceSpan(
  samples: Float32Array,
  sampleRate: number,
): { start: number; end: number } | null {
  const frame = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
  const levels = frameLevels(samples, frame);
  if (levels.length === 0) return null;

  const sorted = [...levels].sort((a, b) => a - b);
  const room = sorted[Math.floor(sorted.length * 0.05)]!;
  const loudest = sorted[sorted.length - 1]!;
  if (loudest < MIN_VOICE_RMS) return null;

  // Capped well below the loudest frame: a recording that is nearly all voice has no
  // quiet stretch to measure the room by, and its "room" would otherwise be the voice.
  const threshold = Math.min(loudest * 0.3, Math.max(room * 4, loudest * 0.1, 0.003));
  const first = levels.findIndex((l) => l >= threshold);
  if (first < 0) return null;
  let last = levels.length - 1;
  while (last > first && levels[last]! < threshold) last--;

  return {
    start: first * frame,
    end: Math.min(samples.length, (last + 1) * frame),
  };
}

/**
 * The voice, cut cleanly with an even margin on both sides, and levelled.
 *
 * The margin after the voice is room sound as far as the recording goes and silence
 * after that, so every clip ends the same distance after its last word — which is what
 * lets `withPause` promise a pause of a given length.
 */
export function prepareClip(samples: Float32Array, sampleRate: number): Float32Array | null {
  const span = voiceSpan(samples, sampleRate);
  if (!span) return null;

  const edge = Math.round(EDGE_SECONDS * sampleRate);
  const start = Math.max(0, span.start - edge);
  const end = Math.min(samples.length, span.end + edge);

  // Where the recording had less than the margin — speaking straight after the tap —
  // the rest of it is silence, in front as behind.
  const kept = samples.subarray(start, end);
  const at = edge - (span.start - start);
  const out = new Float32Array(edge + (span.end - span.start) + edge);
  out.set(kept, at);

  let peak = 0;
  for (let i = 0; i < kept.length; i++) peak = Math.max(peak, Math.abs(kept[i]!));
  const gain = peak > 0 ? Math.min(MAX_GAIN, TARGET_PEAK / peak) : 1;

  const fade = Math.round(FADE_SECONDS * sampleRate);
  for (let i = 0; i < kept.length; i++) {
    let g = gain;
    if (i < fade) g *= i / fade;
    if (i >= kept.length - fade) g *= (kept.length - 1 - i) / fade;
    out[at + i] = out[at + i]! * g;
  }
  return out;
}

/** 16-bit PCM WAV, mono. The one format every phone plays. */
export function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const bytes = 44 + samples.length * 2;
  const buffer = new ArrayBuffer(bytes);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };

  text(0, "RIFF");
  view.setUint32(4, bytes - 8, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true); // size of the fmt chunk
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // bytes per second
  view.setUint16(32, 2, true); // bytes per sample frame
  view.setUint16(34, 16, true); // bits per sample
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

/**
 * A stored WAV clip with silence appended, so that it loops with this pause.
 *
 * The pause is the gap from the end of the voice to its start in the next round: the
 * clip's own margins plus the silence added here. It lives IN the file rather than in a
 * player that waits between rounds — a player waiting needs a timer, and timers are what
 * a phone stops running once the screen is off; a file that simply loops keeps going.
 *
 * Works on the bytes, without decoding: copy the header and the samples, add zeros,
 * correct the two sizes. Fast enough to do inside a tap, which matters on an iPhone (see
 * `useSoothe`). Null for anything that is not a plain PCM WAV — the phones' own formats
 * from the fallback path then play without the extra pause.
 */
export function withPause(wav: ArrayBuffer, pauseSeconds: number): ArrayBuffer | null {
  const view = new DataView(wav);
  const tag = (offset: number) =>
    String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(offset + i)));
  if (wav.byteLength < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;

  let sampleRate = 0;
  let blockAlign = 0;
  let offset = 12;
  while (offset + 8 <= wav.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    if (id === "fmt ") {
      if (view.getUint16(offset + 8, true) !== 1) return null; // not PCM
      sampleRate = view.getUint32(offset + 12, true);
      blockAlign = view.getUint16(offset + 20, true);
    } else if (id === "data") {
      if (!sampleRate || !blockAlign) return null;
      const dataStart = offset + 8;
      const dataSize = Math.min(size, wav.byteLength - dataStart);
      const extra = Math.max(0, pauseSeconds - 2 * EDGE_SECONDS);
      const silence = Math.round(extra * sampleRate) * blockAlign;

      const out = new Uint8Array(dataStart + dataSize + silence);
      out.set(new Uint8Array(wav, 0, dataStart + dataSize));
      const outView = new DataView(out.buffer);
      outView.setUint32(4, out.byteLength - 8, true);
      outView.setUint32(offset + 4, dataSize + silence, true);
      return out.buffer;
    }
    offset += 8 + size + (size % 2);
  }
  return null;
}

/* ── With the browser's audio engine ────────────────────────────────────────── */

export class NothingHeardError extends Error {
  constructor() {
    super("nothing heard");
    this.name = "NothingHeardError";
  }
}

export type PreparedVoice = {
  blob: Blob;
  /** Length of the voice with its margins. Null when it could not be measured. */
  seconds: number | null;
};

async function resample(samples: Float32Array, from: number, to: number): Promise<Float32Array> {
  if (from === to || typeof OfflineAudioContext === "undefined") return samples;
  const context = new OfflineAudioContext(1, Math.ceil((samples.length * to) / from), to);
  const buffer = context.createBuffer(1, samples.length, from);
  buffer.getChannelData(0).set(samples);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start();
  return (await context.startRendering()).getChannelData(0);
}

/**
 * From what the microphone gave to the file that gets uploaded.
 *
 * If the phone cannot decode its own recording — it happens — the original is used as
 * it is. That phone can certainly play it back; whether the other one can depends on
 * the two phones, and a recording that might not play everywhere is still better than
 * none.
 */
export async function prepareRecording(
  recording: Blob,
  context: BaseAudioContext,
): Promise<PreparedVoice> {
  let decoded: AudioBuffer;
  try {
    decoded = await context.decodeAudioData(await recording.arrayBuffer());
  } catch {
    return { blob: recording, seconds: null };
  }

  const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) =>
    decoded.getChannelData(i),
  );
  const clip = prepareClip(mixToMono(channels), decoded.sampleRate);
  if (!clip) throw new NothingHeardError();

  let samples = clip;
  let rate = decoded.sampleRate;
  try {
    samples = await resample(clip, decoded.sampleRate, OUTPUT_SAMPLE_RATE);
    rate = OUTPUT_SAMPLE_RATE;
  } catch {
    // Keep the original rate: a larger file, the same sound.
  }

  return {
    blob: new Blob([encodeWav(samples, rate)], { type: "audio/wav" }),
    seconds: samples.length / rate,
  };
}
