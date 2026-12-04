import { describe, expect, it } from "vitest";
import { isFarFrom, parseWeight } from "./weight.ts";

/**
 * The input that produced a seven-gram baby. Every way of writing 7.4 kg has to land on
 * 7400 g, and nothing may be silently rounded away.
 */
describe("A weight as people type it", () => {
  it("reads small numbers as kilograms", () => {
    expect(parseWeight("7,4")).toEqual({ grams: 7400, typedAs: "kg" });
    expect(parseWeight("7.4")).toEqual({ grams: 7400, typedAs: "kg" });
    expect(parseWeight("3,25")).toEqual({ grams: 3250, typedAs: "kg" });
    expect(parseWeight("7")).toEqual({ grams: 7000, typedAs: "kg" });
  });

  it("reads large numbers as grams", () => {
    expect(parseWeight("7400")).toEqual({ grams: 7400, typedAs: "g" });
    expect(parseWeight("3250")).toEqual({ grams: 3250, typedAs: "g" });
  });

  /** "7.400" with a German thousands point means 7400 g — and as kilograms it is too. */
  it("survives the German thousands point", () => {
    expect(parseWeight("7.400")?.grams).toBe(7400);
    expect(parseWeight("12.500")?.grams).toBe(12500);
  });

  it("takes nothing, or nonsense, as no weight at all", () => {
    expect(parseWeight("")).toBeNull();
    expect(parseWeight("  ")).toBeNull();
    expect(parseWeight("abc")).toBeNull();
    expect(parseWeight("0")).toBeNull();
  });
});

describe("A weight far from the last one", () => {
  it("is flagged when a unit slipped", () => {
    expect(isFarFrom(7, 6500)).toBe(true);
    expect(isFarFrom(74000, 6500)).toBe(true);
  });

  it("is not flagged for a real change between weighings", () => {
    expect(isFarFrom(7400, 6500)).toBe(false);
    expect(isFarFrom(6300, 6500)).toBe(false);
  });

  it("has nothing to compare with the first time", () => {
    expect(isFarFrom(3200, null)).toBe(false);
  });
});
