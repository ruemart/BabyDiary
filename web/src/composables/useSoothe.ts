import { computed, reactive, ref } from "vue";
import { withPause } from "../utils/voiceAudio.ts";

/**
 * Playing a recorded voice in a loop — "ganz ruhig", for as long as it takes.
 *
 * ONE PLAYER FOR THE WHOLE APP. The sound has to keep going when the sheet closes, when
 * somebody switches to the history to note the time, when the screen goes dark. So the
 * player lives in this module, not in a component, and the home screen, the sheet and the
 * bar at the top of every other screen all look at the same one.
 *
 * WHY AN <audio> ELEMENT AND NOT WEB AUDIO, although Web Audio loops more precisely:
 *
 * - The volume buttons on the side of the phone set the MEDIA volume, and that is what
 *   an audio element plays at. On the iPhone the element's own volume cannot even be
 *   set from a page; the buttons are the only volume control there is — which is
 *   exactly what was asked for.
 * - The iPhone's silent switch mutes Web Audio, but not media.
 * - Media keeps playing with the screen locked, and shows up on the lock screen with a
 *   stop button. Web Audio is suspended.
 *
 * The seam the element might leave between two rounds does not matter here: every round
 * ends in a pause anyway. The pause is chosen when playing and written into the file
 * that loops (see `withPause`), rather than waited out by a timer between the rounds.
 *
 * THE TIMER does not cut the voice off mid-word. When the time is up the loop is simply
 * switched off, the current round finishes on its own, and the sound ends in its pause —
 * the way a person would stop. It also means the stop does not depend on a JavaScript
 * timer firing at the right moment, which a phone with its screen off does not promise:
 * whichever runs first — the clock, or the element reporting its progress — ends it.
 */

export type SootheVoice = { id: string; name: string; mediaId: string };

/** What the player needs of an audio element; a fake in the tests. */
export type AudioLike = {
  src: string;
  loop: boolean;
  currentTime: number;
  readonly paused: boolean;
  play(): Promise<void>;
  pause(): void;
  addEventListener(type: "timeupdate" | "ended" | "pause", listener: () => void): void;
};

export type SoothePhase = "idle" | "playing" | "finishing";

export function createSoothePlayer(audio: AudioLike, clock: () => number = Date.now) {
  const state = reactive({
    phase: "idle" as SoothePhase,
    voice: null as SootheVoice | null,
    /** When the loop is switched off. Null: until somebody stops it. */
    endsAt: null as number | null,
    /** The minutes last chosen, so the sheet can show which chip is on. */
    minutes: null as number | null,
    /** Why the last attempt to play did not start, for the sheet to say. */
    error: null as string | null,
  });

  function checkTime() {
    if (state.phase !== "playing" || state.endsAt === null) return;
    if (clock() < state.endsAt) return;
    audio.loop = false;
    state.phase = "finishing";
  }

  function reset() {
    state.phase = "idle";
    state.voice = null;
    state.endsAt = null;
    clearMediaSession();
  }

  audio.addEventListener("timeupdate", checkTime);
  audio.addEventListener("ended", reset);
  // Paused from outside: the stop button on the lock screen, a phone call, another app
  // taking the sound. Whatever it was, the voice is no longer playing, and the screen
  // must not go on claiming it is.
  //
  // The element reports a pause as an event that arrives LATER — also the one it reports
  // when a new voice replaces the old. By then the new one is playing again, so only a
  // pause that is still a pause when it arrives counts. The player's own stop has
  // already set everything to idle and makes this a no-op.
  audio.addEventListener("pause", () => {
    if (state.phase !== "idle" && audio.paused) reset();
  });

  const ticker = setInterval(checkTime, 1000);

  function deadline(minutes: number | null): number | null {
    return minutes === null ? null : clock() + minutes * 60_000;
  }

  /**
   * Start a voice, or switch to another one.
   *
   * Synchronous up to `play()` on purpose: an iPhone only lets a page start sound
   * straight out of a tap. The recording therefore has to be loaded already — see
   * `useVoiceFiles` — and an `await` in front of this would cost the permission.
   */
  function play(voice: SootheVoice, url: string, minutes: number | null, title: string) {
    state.error = null;
    if (audio.src !== url) audio.src = url;
    audio.currentTime = 0;
    audio.loop = true;

    state.voice = voice;
    state.minutes = minutes;
    state.endsAt = deadline(minutes);
    state.phase = "playing";
    setMediaSession(title, stop);

    audio.play().catch((error: unknown) => {
      state.error = error instanceof Error ? error.name : String(error);
      reset();
    });
  }

  /**
   * The same voice from another file — the pause changed. Timer and voice stay as they
   * are; the round starts again from the top.
   */
  function swap(url: string) {
    if (state.phase === "idle") return;
    audio.src = url;
    audio.currentTime = 0;
    audio.loop = state.phase === "playing";
    audio.play().catch(() => reset());
  }

  /** A new timer, counted from now. Also brings back a loop that was about to end. */
  function setTimer(minutes: number | null) {
    state.minutes = minutes;
    if (state.phase === "idle") return;
    state.endsAt = deadline(minutes);
    audio.loop = true;
    state.phase = "playing";
    checkTime();
  }

  function stop() {
    reset();
    audio.pause();
  }

  return { state, play, swap, setTimer, stop, checkTime, dispose: () => clearInterval(ticker) };
}

export type SoothePlayer = ReturnType<typeof createSoothePlayer>;

/* ── Lock screen ──────────────────────────────────────────────────────────── */

function setMediaSession(title: string, stop: () => void) {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title,
      artwork: [{ src: "/icon-512.png", sizes: "512x512", type: "image/png" }],
    });
    // Pause on the lock screen means stop: there is nothing to resume halfway through.
    navigator.mediaSession.setActionHandler("pause", stop);
    navigator.mediaSession.setActionHandler("stop", stop);
    navigator.mediaSession.playbackState = "playing";
  } catch {
    // A lock screen without our title is no reason not to play.
  }
}

function clearMediaSession() {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = "none";
  } catch {
    // Nothing to tidy up then.
  }
}

/* ── The app's one player ─────────────────────────────────────────────────── */

let player: SoothePlayer | null = null;
const now = ref(Date.now());

/** The pauses between two rounds to choose from, in seconds. */
export const PAUSE_OPTIONS = [0.5, 1, 2, 3, 5] as const;
const PAUSE_KEY = "bd-soothe-pause";

function storedPause(): number {
  const n = Number(typeof localStorage === "undefined" ? NaN : localStorage.getItem(PAUSE_KEY));
  return (PAUSE_OPTIONS as readonly number[]).includes(n) ? n : 1;
}

/** Remembered on this phone: the pause that suits this parent's way of saying it. */
const pauseSeconds = ref(storedPause());

/**
 * The recordings, fetched ahead of time and held in memory.
 *
 * Fetched rather than handed to the element as `/api/media/...`: the service worker
 * answers media from its cache, and Safari asks for sound in byte ranges, which a cached
 * whole file does not answer — the element would stay silent. Held as bytes because the
 * pause is added to them at the moment of playing, and that has to happen within the tap.
 * Once fetched the service worker keeps the file for nights without a connection.
 */
const files = new Map<string, { bytes: ArrayBuffer; type: string }>();
const loaded = reactive(new Set<string>());
const loading = new Map<string, Promise<boolean>>();
/** Playable URLs per recording and pause. A handful at most: two voices, five pauses. */
const urls = new Map<string, string>();

async function load(mediaId: string): Promise<boolean> {
  if (files.has(mediaId)) return true;
  let pending = loading.get(mediaId);
  if (!pending) {
    pending = (async () => {
      try {
        const res = await fetch(`/api/media/${mediaId}`, { credentials: "same-origin" });
        if (!res.ok) return false;
        const type = res.headers.get("content-type") ?? "audio/wav";
        files.set(mediaId, { bytes: await res.arrayBuffer(), type });
        loaded.add(mediaId);
        return true;
      } catch {
        return false;
      } finally {
        loading.delete(mediaId);
      }
    })();
    loading.set(mediaId, pending);
  }
  return pending;
}

/** The loop for this recording and pause, built on the spot. Synchronous, for the tap. */
function urlFor(mediaId: string, pause: number): string | null {
  const key = `${mediaId}@${pause}`;
  const known = urls.get(key);
  if (known) return known;
  const file = files.get(mediaId);
  if (!file) return null;
  const padded = withPause(file.bytes, pause);
  const blob = padded
    ? new Blob([padded], { type: "audio/wav" })
    : new Blob([file.bytes], { type: file.type });
  const url = URL.createObjectURL(blob);
  urls.set(key, url);
  return url;
}

/** A loop from a recording that is not uploaded yet — for listening before saving. */
export function previewUrl(bytes: ArrayBuffer, type: string, pause: number): string {
  const padded = withPause(bytes, pause);
  return URL.createObjectURL(
    padded ? new Blob([padded], { type: "audio/wav" }) : new Blob([bytes], { type }),
  );
}

export function useSoothe() {
  if (!player) {
    player = createSoothePlayer(new Audio());
    setInterval(() => (now.value = Date.now()), 1000);
  }
  const p = player;

  /** Seconds left on the timer; null without one or while nothing plays. */
  const remainingSeconds = computed(() => {
    if (p.state.phase === "idle" || p.state.endsAt === null) return null;
    return Math.max(0, Math.round((p.state.endsAt - now.value) / 1000));
  });

  return {
    state: p.state,
    remainingSeconds,
    pauseSeconds,
    isLoaded: (mediaId: string) => loaded.has(mediaId),
    /** Fetch every recording now, so a tap at night finds it ready. */
    warm: (mediaIds: string[]) => mediaIds.forEach((id) => void load(id)),
    load,
    /** The playable loop with the current pause, if the recording is here. */
    urlFor: (mediaId: string) => urlFor(mediaId, pauseSeconds.value),
    play(voice: SootheVoice, minutes: number | null, title: string): boolean {
      const url = urlFor(voice.mediaId, pauseSeconds.value);
      if (!url) {
        void load(voice.mediaId);
        return false;
      }
      now.value = Date.now();
      p.play(voice, url, minutes, title);
      return true;
    },
    /** A new pause; while playing it applies at once, timer and voice unchanged. */
    setPause(seconds: number) {
      pauseSeconds.value = seconds;
      localStorage.setItem(PAUSE_KEY, String(seconds));
      const voice = p.state.voice;
      if (!voice || p.state.phase === "idle") return;
      const url = urlFor(voice.mediaId, seconds);
      if (url) p.swap(url);
    },
    setTimer: (minutes: number | null) => {
      now.value = Date.now();
      p.setTimer(minutes);
    },
    stop: () => p.stop(),
  };
}

/** "12:05" — minutes and seconds left. */
export function formatRemaining(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
