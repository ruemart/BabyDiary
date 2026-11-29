import { describe, expect, it } from "vitest";
import { slotStates, type MealSlot } from "@babydiary/shared";
import { nextPlanStep } from "./solidsPlan.ts";
import type { LocalEntry } from "../db/local.ts";

/**
 * The one sentence the feeding plan is allowed to say. Its whole value is in staying
 * quiet at the right times: before the child is old enough, before the current meal has
 * been going for a month, and in countries the plan was not written for.
 */

const TZ = "Europe/Berlin";
const BIRTH = "2026-07-11";

function meal(day: string, slot: MealSlot): LocalEntry {
  return {
    id: `${slot}-${day}`,
    type: "solids",
    startedAt: `${day}T11:00:00.000Z`,
    mealSlot: slot,
    label: "Brei",
    dishId: "d",
    solidsAmount: 5,
    solidsUnit: "spoons",
  } as LocalEntry;
}

/** A meal given every day from `from` to `to`. */
function daily(slot: MealSlot, from: string, to: string): LocalEntry[] {
  const out: LocalEntry[] = [];
  for (let d = new Date(`${from}T12:00:00Z`); d <= new Date(`${to}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(meal(d.toISOString().slice(0, 10), slot));
  }
  return out;
}

const step = (entries: LocalEntry[], today: string, region = "de") =>
  nextPlanStep(region, BIRTH, slotStates(entries, TZ, new Date(`${today}T12:00:00Z`)), today);

describe("The next step of the feeding plan", () => {
  it("suggests the evening meal a month after lunch started, once she is old enough", () => {
    expect(step(daily("midday", "2026-11-29", "2026-12-28"), "2026-12-28")).toEqual({
      slot: "evening",
      previous: "midday",
      weeks: 4,
    });
  });

  it("stays quiet before lunch has been going for four weeks", () => {
    expect(step(daily("midday", "2026-11-29", "2026-12-20"), "2026-12-20")).toBeNull();
  });

  it("stays quiet while she is too young, however long lunch has been going", () => {
    // Started at four months exactly; four weeks later she is still short of five months.
    const early = nextPlanStep(
      "de",
      "2026-08-01",
      slotStates(daily("midday", "2026-12-01", "2026-12-29"), TZ, new Date("2026-12-29T12:00:00Z")),
      "2026-12-29",
    );
    expect(early).toBeNull();
  });

  it("says nothing before the first spoon", () => {
    expect(step([], "2026-12-28")).toBeNull();
  });

  it("says nothing in a country it was not written for", () => {
    expect(step(daily("midday", "2026-11-29", "2026-12-28"), "2026-12-28", "at")).toBeNull();
  });

  it("moves on to the afternoon once the evening meal is under way", () => {
    const entries = [
      ...daily("midday", "2026-11-29", "2027-02-01"),
      ...daily("evening", "2026-12-29", "2027-02-01"),
    ];
    expect(step(entries, "2027-02-01")?.slot).toBe("afternoon");
  });

  it("lets a household go its own way without nagging", () => {
    // Evening skipped, afternoon started: the plan's next gap is the evening, but it
    // was the household's choice and the previous meal is going — so it still only
    // suggests, and only once.
    const entries = [
      ...daily("midday", "2026-11-29", "2027-01-10"),
      ...daily("afternoon", "2026-12-29", "2027-01-10"),
    ];
    expect(step(entries, "2027-01-10")?.slot).toBe("evening");
  });
});
