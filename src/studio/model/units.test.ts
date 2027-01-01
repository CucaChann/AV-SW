import { describe, expect, it } from "vitest";
import { ELEMENTS } from "../scene/elements";
import { feet, formatLength, inches, lengthWithin, parseLength, readNumber, toInches } from "./units";

describe("typing a length", () => {
  const roomHeight = [2, 7] as const;

  it("reads a number alone as feet or meters", () => {
    expect(lengthWithin("9", "imperial", ...roomHeight)).toBeCloseTo(feet(9), 6);
    expect(lengthWithin("9.5", "imperial", ...roomHeight)).toBeCloseTo(feet(9.5), 6);
    expect(lengthWithin("2.9", "metric", ...roomHeight)).toBeCloseTo(2.9, 6);
    // Low on the wall both would fit, and feet are the rule.
    expect(lengthWithin("3", "imperial", 0, 2.4)).toBeCloseTo(feet(3), 6);
  });

  it("reads it as inches or millimeters where only those fit", () => {
    expect(lengthWithin("114", "imperial", ...roomHeight)).toBeCloseTo(inches(114), 6);
    expect(lengthWithin("2900", "metric", ...roomHeight)).toBeCloseTo(2.9, 6);
  });

  it("takes every furniture size back as plain inches or millimeters", () => {
    for (const { label: piece, params } of ELEMENTS) {
      for (const { kind, label, min, max, default: size } of params) {
        if (kind !== "length") continue;
        const typed = toInches(size);
        // Feet stay the rule where both fit, as for a bed 4 1/2" off the wall.
        if (feet(typed) > max) expect(lengthWithin(String(typed), "imperial", min, max), `${piece}, ${label}`).toBeCloseTo(size, 6);
        expect(lengthWithin(String(size * 1000), "metric", min, max), `${piece}, ${label}`).toBeCloseTo(size, 6);
      }
    }
  });

  it("reads it as what comes closer to what was measured", () => {
    const about = (text: string, meters: number, units: "imperial" | "metric" = "imperial") => lengthWithin(text, units, 0.05, 300, meters);
    // A wall 59 ft long, written in inches or in feet.
    expect(about("708", 18)).toBeCloseTo(inches(708), 6);
    expect(about("59", 18)).toBeCloseTo(feet(59), 6);
    expect(about("59", 1.6)).toBeCloseTo(inches(59), 6);
    expect(about("18000", 17.4, "metric")).toBeCloseTo(18, 6);
    expect(about("18", 17.4, "metric")).toBeCloseTo(18, 6);
    // With its unit it means that one.
    expect(about("708'", 18)).toBeCloseTo(feet(708), 6);
  });

  it("refuses what doesn't fit instead of cutting it", () => {
    for (const text of ["-3", "40", "1'", "25ft", "8 m", "wide", ""]) expect(lengthWithin(text, "imperial", ...roomHeight), text).toBeNull();
    expect(lengthWithin("29", "metric", ...roomHeight)).toBeNull();
  });

  it("takes the limits the way they are printed", () => {
    for (const units of ["imperial", "metric"] as const) {
      for (const limit of [0.03, 0.12, 2, 2.057, 6.996, 7]) {
        const text = formatLength(limit, units);
        expect(lengthWithin(text, units, limit, 20), `from ${text}`).toBeCloseTo(limit, 2);
        expect(lengthWithin(text, units, limit, 20)).toBeGreaterThanOrEqual(limit);
        expect(lengthWithin(text, units, 0, limit), `to ${text}`).toBeLessThanOrEqual(limit);
      }
    }
  });

  it("reads commas between thousands and before decimals", () => {
    expect(parseLength("1,200 mm", "metric")).toBeCloseTo(1.2, 6);
    expect(parseLength("12,500mm", "imperial")).toBeCloseTo(12.5, 6);
    expect(lengthWithin("2,900", "metric", ...roomHeight)).toBeCloseTo(2.9, 6);
    expect(parseLength("2,9 m", "metric")).toBeCloseTo(2.9, 6);
    expect(parseLength("2,95 m", "metric")).toBeCloseTo(2.95, 6);
    expect(parseLength("0,125 m", "metric")).toBeCloseTo(0.125, 6);
  });
});

describe("typing a number", () => {
  it("reads commas the same way", () => {
    expect(readNumber("1,200")).toBe(1200);
    expect(readNumber("1,200,000.5")).toBe(1200000.5);
    expect(readNumber(" 2,5 ")).toBe(2.5);
    expect(readNumber("0,125")).toBe(0.125);
    expect(readNumber("-90")).toBe(-90);
  });

  it("refuses what isn't a number", () => {
    for (const text of ["", " ", "ten", "1.2.3", "1,2,3", "5 W"]) expect(readNumber(text), text).toBeNull();
  });
});
