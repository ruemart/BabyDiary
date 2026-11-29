import { describe, expect, it } from "vitest";
import type { MealSlot } from "@babydiary/shared";
import { solidsStats } from "./useSolidsStats.ts";
import type { LocalEntry } from "../db/local.ts";

/**
 * The solids card. What matters is what it must NOT do: add spoons to portions, call
 * the bottle after a bowl a feed of its own, or claim a meal has been taken over when
 * there is no first week to compare against.
 */

const TZ = "Europe/Berlin";
const TODAY = "2026-12-20";

/** Berlin is UTC+1 in winter. */
function at(day: string, time: string): string {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return new Date(Date.parse(`${day}T00:00:00Z`) + ((h - 1) * 60 + m) * 60_000).toISOString();
}

function meal(
  id: string,
  day: string,
  slot: MealSlot,
  over: Partial<LocalEntry> = {},
): LocalEntry {
  return {
    id,
    type: "solids",
    startedAt: at(day, slot === "midday" ? "12:00" : "18:00"),
    mealSlot: slot,
    label: "Pastinake",
    dishId: "dish-1",
    solidsAmount: 5,
    solidsUnit: "spoons",
    acceptance: null,
    ...over,
  } as LocalEntry;
}

function feed(id: string, startedAt: string, amountMl: number): LocalEntry {
  return { id, type: "feed", startedAt, amountMl, spatUp: false } as LocalEntry;
}

describe("A row per meal of the day", () => {
  it("only has rows for meals that had solids, in the order of the day", () => {
    const stats = solidsStats(
      [meal("e", "2026-12-19", "evening"), meal("m", "2026-12-18", "midday")],
      TZ,
      TODAY,
      30,
    );
    expect(stats.rows.map((r) => r.slot)).toEqual(["midday", "evening"]);
  });

  /** A spoon of what, out of a jar of what size? The two never meet. */
  it("keeps spoons and portions apart", () => {
    const stats = solidsStats(
      [
        meal("a", "2026-12-19", "midday", { solidsAmount: 12 }),
        meal("b", "2026-12-20", "midday", { solidsAmount: 0.75, solidsUnit: "portions" }),
      ],
      TZ,
      TODAY,
      30,
    );
    const cells = stats.rows[0]!.cells;
    expect(cells.find((c) => c.day === "2026-12-19")).toMatchObject({ spoons: 12, portions: null });
    expect(cells.find((c) => c.day === "2026-12-20")).toMatchObject({ spoons: null, portions: 0.75 });
    expect(stats.maxSpoons).toBe(12);
  });

  it("says since when, even from before the window", () => {
    const stats = solidsStats(
      [meal("old", "2026-10-01", "midday"), meal("new", "2026-12-19", "midday")],
      TZ,
      TODAY,
      30,
    );
    expect(stats.rows[0]!.firstDay).toBe("2026-10-01");
    expect(stats.rows[0]!.days).toBe(1);
  });
});

describe("Dishes", () => {
  it("counts each food once, by name, with what she thought of it", () => {
    const stats = solidsStats(
      [
        meal("a", "2026-12-01", "midday", { acceptance: "refused" }),
        meal("b", "2026-12-02", "midday", { acceptance: "liked" }),
        // The same food under a dish set up again later.
        meal("c", "2026-12-03", "midday", { dishId: "dish-2", label: "pastinake ", acceptance: "liked" }),
        meal("d", "2026-12-04", "midday", { dishId: "dish-3", label: "Karotte" }),
      ],
      TZ,
      TODAY,
      30,
    );
    expect(stats.dishes.map((d) => d.name)).toEqual(["Karotte", "Pastinake"]);
    expect(stats.dishes[1]).toMatchObject({
      count: 3,
      firstDay: "2026-12-01",
      liked: 2,
      refused: 1,
      onList: false,
    });
  });
});

describe("Milk after the solids", () => {
  /** Twenty days of lunch: the bottle after it shrinking from 150 ml to nothing. */
  function weaning(): LocalEntry[] {
    const entries: LocalEntry[] = [];
    for (let i = 0; i < 20; i++) {
      const day = `2026-12-${String(i + 1).padStart(2, "0")}`;
      entries.push(meal(`m${i}`, day, "midday"));
      const ml = i < 7 ? 150 : i < 13 ? 80 : 0;
      if (ml) entries.push(feed(`f${i}`, at(day, "12:20"), ml));
    }
    return entries;
  }

  it("compares the first week with the last seven days, counting no bottle as 0 ml", () => {
    expect(solidsStats(weaning(), TZ, TODAY, 30).topUps).toEqual([
      { slot: "midday", startMl: 150, nowMl: 0 },
    ]);
  });

  it("says nothing while the first week and the last are still the same days", () => {
    expect(solidsStats(weaning().slice(0, 10), TZ, "2026-12-05", 30).topUps).toEqual([]);
  });

  it("does not count a bottle long after the solids as one given with them", () => {
    const entries = weaning().map((e) =>
      e.type === "feed" ? { ...e, startedAt: at(e.startedAt.slice(0, 10), "15:00") } : e,
    );
    expect(solidsStats(entries, TZ, TODAY, 30).topUps).toEqual([]);
  });
});
