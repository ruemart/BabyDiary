import { describe, expect, it } from "vitest";
import {
  EDGE_SECONDS,
  encodeWav,
  mixToMono,
  prepareClip,
  voiceSpan,
  withPause,
} from "./voiceAudio.ts";

/**
 * The recording has to loop for half an hour without anyone noticing the seam: no click,
 * no breath of room noise doubled up, the same pause every time, and the same loudness
 * whichever parent recorded it.
 */

const RATE = 8000;

/** Room noise, then a "voice" (a tone) for `voice` seconds, then room noise again. */
function recording(before: number, voice: number, after: number, loudness = 0.5): Float32Array {
  const total = Math.round((before + voice + after) * RATE);
  const out = new Float32Array(total);
  let seed = 1;
  const noise = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647 - 0.5) * 0.004;
  };
  for (let i = 0; i < total; i++) {
    const t = i / RATE;
    const speaking = t >= before && t < before + voice;
    out[i] = noise() + (speaking ? loudness * Math.sin(2 * Math.PI * 220 * t) : 0);
  }
  return out;
}

describe("Finding the voice", () => {
  it("finds where the speaking starts and stops, within a frame", () => {
    const span = voiceSpan(recording(0.8, 2, 1.2), RATE)!;
    expect(span.start / RATE).toBeCloseTo(0.8, 1);
    expect(span.end / RATE).toBeCloseTo(2.8, 1);
  });

  /** Stop tapped the moment the last word ended: hardly any room left to measure. */
  it("still finds it when the recording is nearly all voice", () => {
    const span = voiceSpan(recording(0.05, 3, 0.05), RATE)!;
    expect((span.end - span.start) / RATE).toBeCloseTo(3, 1);
  });

  it("hears nothing in a recording of the room alone", () => {
    expect(voiceSpan(recording(2, 0, 0), RATE)).toBeNull();
  });
});

describe("The clip", () => {
  it("is the voice with the same margin on both sides, whatever was around it", () => {
    const short = prepareClip(recording(0.1, 2, 0.05), RATE)!;
    const long = prepareClip(recording(1.5, 2, 3), RATE)!;
    for (const clip of [short, long]) {
      expect(clip.length / RATE).toBeCloseTo(2 + 2 * EDGE_SECONDS, 1);
    }
  });

  /** A cut through a waveform clicks — at the seam that is twice per repetition. */
  it("starts and ends at silence, so the seam does not click", () => {
    const clip = prepareClip(recording(0, 2, 0), RATE)!;
    expect(Math.abs(clip[0]!)).toBeLessThan(0.01);
    expect(Math.abs(clip[clip.length - 1]!)).toBeLessThan(0.01);
  });

  it("brings a quiet and a loud recording to the same level", () => {
    const peak = (s: Float32Array) => s.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const quiet = prepareClip(recording(0.5, 1, 0.5, 0.1), RATE)!;
    const loud = prepareClip(recording(0.5, 1, 0.5, 0.8), RATE)!;
    expect(peak(quiet)).toBeCloseTo(peak(loud), 1);
  });

  it("gives up on a recording with nothing in it", () => {
    expect(prepareClip(recording(2, 0, 0), RATE)).toBeNull();
  });
});

/**
 * The pause is chosen when playing. It has to be the pause asked for — from the last word
 * to the first word of the next round — and the file has to stay a valid WAV.
 */
describe("The pause between the rounds", () => {
  const clip = encodeWav(new Float32Array(Math.round(2.4 * RATE)).fill(0.25), RATE);
  const seconds = (wav: ArrayBuffer) => new DataView(wav).getUint32(40, true) / 2 / RATE;

  it("adds silence so that margins plus silence make the pause", () => {
    // 2.4 s clip = 2 s voice + 0.2 s margin either side.
    expect(seconds(withPause(clip, 3)!)).toBeCloseTo(2.4 + (3 - 2 * EDGE_SECONDS), 3);
    expect(seconds(withPause(clip, 0.5)!)).toBeCloseTo(2.4 + 0.1, 3);
  });

  it("adds nothing for a pause shorter than the margins", () => {
    expect(seconds(withPause(clip, 0.2)!)).toBeCloseTo(2.4, 3);
  });

  it("keeps the header consistent with the new length", () => {
    const wav = withPause(clip, 2)!;
    const view = new DataView(wav);
    expect(view.getUint32(4, true)).toBe(wav.byteLength - 8);
    expect(view.getUint32(40, true)).toBe(wav.byteLength - 44);
    // The voice is untouched, the end is silence.
    expect(view.getInt16(44, true)).toBe(new DataView(clip).getInt16(44, true));
    expect(view.getInt16(wav.byteLength - 2, true)).toBe(0);
  });

  it("leaves anything but a PCM WAV alone", () => {
    expect(withPause(new TextEncoder().encode("not a wav file at all, really not").buffer as ArrayBuffer, 2)).toBeNull();
  });
});

describe("The file", () => {
  it("is a mono 16-bit WAV a phone can read", () => {
    const wav = new DataView(encodeWav(new Float32Array([0, 1, -1, 0.5]), 24000));
    const text = (o: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => wav.getUint8(o + i)));
    expect(text(0)).toBe("RIFF");
    expect(text(8)).toBe("WAVE");
    expect(wav.getUint16(22, true)).toBe(1);
    expect(wav.getUint32(24, true)).toBe(24000);
    expect(wav.getUint32(40, true)).toBe(8);
    expect(wav.getInt16(46, true)).toBe(32767);
    expect(wav.getInt16(48, true)).toBe(-32768);
  });

  it("mixes stereo down to one channel", () => {
    expect([...mixToMono([new Float32Array([1, 0]), new Float32Array([0, 1])])]).toEqual([0.5, 0.5]);
  });
});
