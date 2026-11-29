import { describe, expect, it } from "vitest";
import { dishBadge, dishesForSlot, firstGivenDays, firstTimeMealIds, lastMealOfDish } from "./solids.ts";
import type { LocalEntry } from "../db/local.ts";

/**
 * What the solids sheet offers first and what it calls new. A wrong first chip costs a
 * tap at every meal; a wrong "new" defeats the reason for asking — one new food at a time.
 */

const TZ = "Europe/Berlin";

function dish(id: string, label: string, slots: LocalEntry["dishSlots"], startedAt = "2026-11-01T10:00:00.000Z"): LocalEntry {
  return { id, type: "dish", label, dishSlots: slots, startedAt } as LocalEntry;
}

function meal(id: string, dishId: string, label: string, startedAt: string, over: Partial<LocalEntry> = {}): LocalEntry {
  return {
    id,
    type: "solids",
    dishId,
    label,
    startedAt,
    mealSlot: "midday",
    solidsAmount: 5,
    solidsUnit: "spoons",
    ...over,
  } as LocalEntry;
}

describe("The dishes for a meal", () => {
  const parsnip = dish("p", "Pastinake", ["midday"], "2026-11-01T10:00:00.000Z");
  const carrot = dish("c", "Karotte", ["midday"], "2026-11-02T10:00:00.000Z");
  const rice = dish("r", "Milchreis", ["evening"]);

  it("offers the one given most recently first", () => {
    const entries = [meal("m1", "c", "Karotte", "2026-11-29T11:00:00.000Z")];
    const { matching, others } = dishesForSlot([parsnip, carrot, rice], entries, "midday");
    expect(matching.map((d) => d.id)).toEqual(["c", "p"]);
    expect(others.map((d) => d.id)).toEqual(["r"]);
  });

  it("falls back to the order they were set up in", () => {
    const { matching } = dishesForSlot([carrot, parsnip], [], "midday");
    expect(matching.map((d) => d.id)).toEqual(["p", "c"]);
  });
});

describe("New, and day N of a new food", () => {
  const entries = [
    meal("m1", "p", "Pastinake", "2026-11-29T11:00:00.000Z"),
    meal("m2", "p", "Pastinake", "2026-11-30T11:00:00.000Z"),
  ];
  const first = firstGivenDays(entries, TZ);

  it("calls a food never given new", () => {
    expect(dishBadge("Karotte", first, "2026-12-02")).toEqual({ kind: "new" });
  });

  it("counts the days of a food being introduced, from its first day", () => {
    expect(dishBadge("Pastinake", first, "2026-12-02")).toEqual({ kind: "day", n: 4 });
  });

  it("stops counting after two weeks", () => {
    expect(dishBadge("Pastinake", first, "2026-12-20")).toBeNull();
  });

  /** Parsnip set up again in spring is still parsnip. */
  it("goes by the food's name, not the dish on the list", () => {
    expect(dishBadge(" pastinake", first, "2026-12-02")).toEqual({ kind: "day", n: 4 });
    expect(firstTimeMealIds([...entries, meal("m3", "p2", "Pastinake", "2026-12-01T11:00:00.000Z")]))
      .toEqual(new Set(["m1"]));
  });
});

describe("The amount from last time", () => {
  it("comes from the same food, even under a dish set up again", () => {
    const entries = [
      meal("m1", "old", "Pastinake", "2026-11-29T11:00:00.000Z", { solidsAmount: 7 }),
      meal("m2", "c", "Karotte", "2026-11-30T11:00:00.000Z", { solidsAmount: 2 }),
    ];
    expect(lastMealOfDish(entries, dish("new", "Pastinake", ["midday"]))?.solidsAmount).toBe(7);
  });
});
