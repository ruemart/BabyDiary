import { describe, expect, it } from "vitest";
import {
  mealClusters,
  mealEvents,
  portionGlyph,
  slotForTime,
  slotStates,
  solidsDueAt,
  topUpFeedIds,
  type MealLike,
  type SolidsLike,
} from "./solids.ts";
import { predictNext } from "./rhythm.ts";
import type { MealSlot } from "./schema.ts";

/**
 * Solids change what a "meal" is, and with it the two things the parents rely on most:
 * when the next one is expected, and what the reminder says. Both fail quietly — an
 * estimate that drifts, a reminder that names the wrong thing — so they are pinned here.
 */

const TZ = "Europe/Berlin";

/** Berlin is UTC+1 in winter: "12:00" local is 11:00Z. */
function local(day: string, time: string): string {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return new Date(Date.parse(`${day}T00:00:00Z`) + ((h - 1) * 60 + m) * 60_000).toISOString();
}

const feed = (id: string, at: string): MealLike => ({ id, type: "feed", startedAt: at });

function solids(
  id: string,
  at: string,
  slot: MealSlot,
  over: Partial<SolidsLike> = {},
): SolidsLike {
  return {
    id,
    type: "solids",
    startedAt: at,
    mealSlot: slot,
    label: "Pastinake",
    dishId: "dish-1",
    solidsAmount: 6,
    solidsUnit: "spoons",
    ...over,
  };
}

describe("A bottle and the solids around it are one meal", () => {
  it("puts the bottle straight after the spoon into the same meal", () => {
    const entries = [
      feed("f1", local("2026-11-30", "09:00")),
      solids("s1", local("2026-11-30", "12:00"), "midday"),
      feed("f2", local("2026-11-30", "12:20")),
      feed("f3", local("2026-11-30", "15:00")),
    ];
    const clusters = mealClusters(entries);

    expect(clusters.map((c) => c.id)).toEqual(["f1", "s1", "f3"]);
    expect(clusters[1]!.feedIds).toEqual(["f2"]);
    expect(topUpFeedIds(entries)).toEqual(new Set(["f2"]));
  });

  it("also joins solids given after a bit of milk", () => {
    const clusters = mealClusters([
      feed("f1", local("2026-11-30", "12:00")),
      solids("s1", local("2026-11-30", "12:15"), "midday"),
    ]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.id).toBe("f1");
  });

  /** Changing this would change every estimate made before solids existed. */
  it("leaves two bottles close together as they always were", () => {
    const clusters = mealClusters([
      feed("f1", local("2026-11-30", "12:00")),
      feed("f2", local("2026-11-30", "12:30")),
    ]);
    expect(clusters).toHaveLength(2);
  });

  it("keeps the meal's id when the bottle afterwards is recorded", () => {
    // The reminder remembers this id so it does not go out twice for one meal.
    const before = mealEvents([solids("s1", local("2026-11-30", "12:00"), "midday")]);
    const after = mealEvents([
      solids("s1", local("2026-11-30", "12:00"), "midday"),
      feed("f2", local("2026-11-30", "12:25")),
    ]);
    expect(after).toEqual(before);
  });

  /**
   * The failure this prevents: the midday bottle replaced by a bowl, and a rhythm of
   * bottles alone seeing a six-hour gap at lunchtime.
   */
  it("keeps the rhythm at three hours when the midday bottle becomes solids", () => {
    const day = "2026-11-30";
    const entries = [
      feed("a", local(day, "06:00")),
      feed("b", local(day, "09:00")),
      solids("c", local(day, "12:00"), "midday"),
      feed("c2", local(day, "12:20")),
      feed("d", local(day, "15:00")),
      feed("e", local(day, "18:00")),
    ];
    expect(predictNext(mealEvents(entries))!.typicalGapMinutes).toBe(180);
  });
});

describe("Which meals of the day are being replaced", () => {
  it("counts a meal from the first time it was given", () => {
    const states = slotStates(
      [solids("s1", local("2026-11-29", "12:10"), "midday")],
      TZ,
      Date.parse(local("2026-11-30", "08:00")),
    );
    expect(states.get("midday")?.active).toBe(true);
    expect(states.has("evening")).toBe(false);
  });

  it("lets a meal skipped for a few days quietly stop counting", () => {
    const entries = [solids("s1", local("2026-11-26", "12:10"), "midday")];
    // Three days without: still counts.
    expect(slotStates(entries, TZ, Date.parse(local("2026-11-29", "08:00"))).get("midday")?.active).toBe(true);
    // Four: not any more.
    expect(slotStates(entries, TZ, Date.parse(local("2026-11-30", "08:00"))).get("midday")?.active).toBe(false);
  });

  it("learns the household's own time once there are two meals", () => {
    const states = slotStates(
      [
        solids("s1", local("2026-11-28", "12:20"), "midday"),
        solids("s2", local("2026-11-29", "12:40"), "midday"),
        solids("s3", local("2026-11-30", "12:30"), "midday"),
      ],
      TZ,
      Date.parse(local("2026-11-30", "18:00")),
    );
    expect(states.get("midday")?.typicalMinutes).toBe(12 * 60 + 30);
  });
});

describe("Which meal a moment is", () => {
  it("goes by the time of day while nothing has been learned", () => {
    expect(slotForTime(local("2026-11-30", "07:30"), TZ)).toBe("morning");
    expect(slotForTime(local("2026-11-30", "12:00"), TZ)).toBe("midday");
    expect(slotForTime(local("2026-11-30", "15:30"), TZ)).toBe("afternoon");
    expect(slotForTime(local("2026-11-30", "18:30"), TZ)).toBe("evening");
  });

  it("calls a late lunch lunch when lunch is late in this house", () => {
    const states = slotStates(
      [
        solids("s1", local("2026-11-28", "13:30"), "midday"),
        solids("s2", local("2026-11-29", "13:40"), "midday"),
      ],
      TZ,
      Date.parse(local("2026-11-30", "14:00")),
    );
    expect(slotForTime(local("2026-11-30", "14:20"), TZ, states)).toBe("midday");
  });
});

describe("Whether the next meal is one of solids", () => {
  const history = [
    solids("s1", local("2026-11-29", "12:20"), "midday", { solidsAmount: 6 }),
    solids("s2", local("2026-11-30", "12:30"), "midday", { solidsAmount: 8 }),
  ];

  it("names the meal and what was given last time", () => {
    const due = solidsDueAt(history, TZ, Date.parse(local("2026-12-01", "12:15")));
    expect(due).toEqual({ slot: "midday", dishName: "Pastinake", amount: 8, unit: "spoons" });
  });

  it("stays a bottle when that meal has already had its solids today", () => {
    const entries = [...history, solids("s3", local("2026-12-01", "11:50"), "midday")];
    expect(solidsDueAt(entries, TZ, Date.parse(local("2026-12-01", "13:00")))).toBeNull();
  });

  it("stays a bottle outside the meal's time", () => {
    // Lunch is around half past twelve here — a bottle at twenty to ten is not lunch.
    expect(solidsDueAt(history, TZ, Date.parse(local("2026-12-01", "09:40")))).toBeNull();
  });

  it("stays a bottle for a meal that has never had solids", () => {
    expect(solidsDueAt(history, TZ, Date.parse(local("2026-12-01", "18:30")))).toBeNull();
  });

  it("stays a bottle once the solids have stopped for a while", () => {
    expect(solidsDueAt(history, TZ, Date.parse(local("2026-12-05", "12:30")))).toBeNull();
  });
});

describe("Portions", () => {
  it("writes them the way people do", () => {
    expect(portionGlyph(0.25)).toBe("¼");
    expect(portionGlyph(0.5)).toBe("½");
    expect(portionGlyph(0.75)).toBe("¾");
    expect(portionGlyph(1)).toBe("1");
    expect(portionGlyph(1.5)).toBe("1½");
  });
});
