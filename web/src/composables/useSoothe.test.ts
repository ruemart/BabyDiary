import { afterEach, describe, expect, it } from "vitest";
import { createSoothePlayer, formatRemaining, type AudioLike } from "./useSoothe.ts";

/**
 * The timer is the part that has to work with nobody watching: the phone lies next to
 * the cot, the screen is off, and after twenty minutes the voice has to stop — at the
 * end of a round, not in the middle of a word.
 */

class FakeAudio implements AudioLike {
  src = "";
  loop = false;
  currentTime = 0;
  paused = true;
  playRejects = false;
  private listeners = new Map<string, (() => void)[]>();

  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  emit(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
  play() {
    if (this.playRejects) return Promise.reject(new DOMException("no", "NotAllowedError"));
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  /** The round ends with the loop switched off. */
  finishRound() {
    if (this.loop) return;
    this.paused = true;
    this.emit("ended");
    this.emit("pause");
  }
}

const mama = { id: "v1", name: "Mama", mediaId: "a.wav" };
const papa = { id: "v2", name: "Papa", mediaId: "b.wav" };

let time = 0;
const clock = () => time;
let players: { dispose(): void }[] = [];

function setup() {
  time = 1_000_000;
  const audio = new FakeAudio();
  const player = createSoothePlayer(audio, clock);
  players.push(player);
  return { audio, player };
}

afterEach(() => {
  players.forEach((p) => p.dispose());
  players = [];
});

describe("Playing a voice", () => {
  it("loops it from the start", () => {
    const { audio, player } = setup();
    player.play(mama, "blob:mama", 20, "Mama");
    expect(audio.src).toBe("blob:mama");
    expect(audio.loop).toBe(true);
    expect(audio.paused).toBe(false);
    expect(player.state.phase).toBe("playing");
  });

  it("switches to the other voice without stopping", () => {
    const { audio, player } = setup();
    player.play(mama, "blob:mama", 20, "Mama");
    player.play(papa, "blob:papa", 20, "Papa");
    // The element reports the old voice's pause late — by then the new one plays.
    audio.emit("pause");
    expect(player.state.voice?.name).toBe("Papa");
    expect(player.state.phase).toBe("playing");
  });

  it("says so when the phone refuses to start the sound", async () => {
    const { audio, player } = setup();
    audio.playRejects = true;
    player.play(mama, "blob:mama", 20, "Mama");
    await Promise.resolve();
    await Promise.resolve();
    expect(player.state.phase).toBe("idle");
    expect(player.state.error).toBe("NotAllowedError");
  });
});

describe("The timer", () => {
  it("lets the round finish once the time is up, then stops", () => {
    const { audio, player } = setup();
    player.play(mama, "blob:mama", 10, "Mama");

    time += 9 * 60_000;
    audio.emit("timeupdate");
    expect(audio.loop).toBe(true);

    time += 61_000;
    audio.emit("timeupdate");
    // Not cut off: the loop is off, the round plays to its end.
    expect(audio.loop).toBe(false);
    expect(audio.paused).toBe(false);
    expect(player.state.phase).toBe("finishing");

    audio.finishRound();
    expect(player.state.phase).toBe("idle");
    expect(player.state.voice).toBeNull();
  });

  /** The element's progress reports may be all there is with the screen off — or none. */
  it("is checked by the clock too, not only by the element", () => {
    const { audio, player } = setup();
    player.play(mama, "blob:mama", 10, "Mama");
    time += 10 * 60_000 + 1;
    player.checkTime();
    expect(audio.loop).toBe(false);
  });

  it("runs without end when none is set", () => {
    const { audio, player } = setup();
    player.play(mama, "blob:mama", null, "Mama");
    time += 5 * 60 * 60_000;
    audio.emit("timeupdate");
    expect(audio.loop).toBe(true);
    expect(player.state.endsAt).toBeNull();
  });

  it("starts again from now when another is chosen — even in the last round", () => {
    const { audio, player } = setup();
    player.play(mama, "blob:mama", 10, "Mama");
    time += 10 * 60_000 + 1;
    audio.emit("timeupdate");
    expect(player.state.phase).toBe("finishing");

    player.setTimer(15);
    expect(audio.loop).toBe(true);
    expect(player.state.phase).toBe("playing");
    expect(player.state.endsAt).toBe(time + 15 * 60_000);
  });
});

describe("Changing the pause while it plays", () => {
  it("swaps the file but keeps the voice and the timer", () => {
    const { audio, player } = setup();
    player.play(mama, "blob:mama-1s", 20, "Mama");
    const endsAt = player.state.endsAt;
    time += 60_000;
    player.swap("blob:mama-3s");
    audio.emit("pause"); // the late report of the old file's pause
    expect(audio.src).toBe("blob:mama-3s");
    expect(audio.loop).toBe(true);
    expect(player.state.phase).toBe("playing");
    expect(player.state.endsAt).toBe(endsAt);
  });

  it("does not start anything while nothing plays", () => {
    const { audio, player } = setup();
    player.swap("blob:mama-3s");
    expect(audio.src).toBe("");
  });
});

describe("Stopping", () => {
  it("stops at once from the button", () => {
    const { audio, player } = setup();
    player.play(mama, "blob:mama", 20, "Mama");
    player.stop();
    expect(audio.paused).toBe(true);
    expect(player.state.phase).toBe("idle");
  });

  /** The lock screen, a phone call, another app taking the sound. */
  it("notices a pause from outside", () => {
    const { audio, player } = setup();
    player.play(mama, "blob:mama", 20, "Mama");
    audio.pause();
    audio.emit("pause");
    expect(player.state.phase).toBe("idle");
  });
});

describe("What is left", () => {
  it("reads as minutes and seconds", () => {
    expect(formatRemaining(14 * 60 + 5)).toBe("14:05");
    expect(formatRemaining(59)).toBe("0:59");
  });
});
