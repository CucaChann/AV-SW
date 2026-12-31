import { describe, expect, it } from "vitest";
import { cctFactors, lightOutput } from "./query";
import type { OutputByCct, Photometry } from "./schema";

const row = (change: Partial<Photometry>): Photometry => ({
  id: "row",
  familyId: "family",
  label: "Row",
  distribution: "linear-diffuse",
  source: { sourceId: "sheet" },
  review: { status: "proposed", proposedBy: "test", proposedOn: "2026-01-01" },
  ...change,
});

const measured = (lumens: number): Photometry["measured"] => ({
  lumens,
  peakDeg: 0,
  peakCdPerLumen: 1,
  half: [20, 20],
  tenth: [30, 30],
  sideHalf: 20,
  sideTenth: 30,
  source: { sourceId: "ies" },
});

describe("light output of a row", () => {
  it("prefers what the sheet prints over the tested file", () => {
    const printed = row({ lumens: 800, inputPowerW: 10, measured: measured(760) });
    expect(lightOutput({ photometry: [printed] }, printed)).toMatchObject({ lumens: 800, inputPowerW: 10, basis: "printed" });
  });

  it("falls back to the lumens in the maker's file", () => {
    const tested = row({ inputPowerW: 12, measured: measured(690) });
    expect(lightOutput({ photometry: [tested] }, tested)).toMatchObject({ lumens: 690, inputPowerW: 12, basis: "file" });
  });

  it("takes a printed light loss off the bare product and keeps its power", () => {
    const bare = row({ id: "bare", lumensPerFt: 200, wattsPerFt: 1.9 });
    const covered = row({ id: "covered", lightLoss: { pct: 45, fromId: "bare" } });
    const output = lightOutput({ photometry: [bare, covered] }, covered);
    expect(output.lumensPerFt).toBeCloseTo(110);
    expect(output).toMatchObject({ wattsPerFt: 1.9, basis: "light-loss" });
  });

  it("says so when nothing is known", () => {
    const unknown = row({ inputPowerW: 18 });
    expect(lightOutput({ photometry: [unknown] }, unknown)).toEqual({ inputPowerW: 18, wattsPerFt: undefined, basis: "unknown" });
  });
});

describe("light output in other color temperatures", () => {
  const table = (values: OutputByCct["values"], unit: OutputByCct["unit"] = "factor"): OutputByCct => ({ unit, values, source: { sourceId: "sheet" } });
  const factorsOf = (family: { outputByCct?: OutputByCct }, change: Partial<Photometry>) =>
    cctFactors(family, row(change))?.values.map(({ cctK, factor, cri }) => [cctK, Math.round(factor * 1000) / 1000, cri]);

  it("reads factors and printed lumens the same way: against the row's own color temperature", () => {
    const factors = table([{ cctK: 2700, value: 0.92 }, { cctK: 3000, value: 1 }, { cctK: 3500, value: 1.03 }]);
    expect(factorsOf({ outputByCct: factors }, { cctK: 3000 })).toEqual([[2700, 0.92, undefined], [3000, 1, undefined], [3500, 1.03, undefined]]);
    expect(factorsOf({ outputByCct: factors }, { cctK: 2700 })).toEqual([[2700, 1, undefined], [3000, 1.087, undefined], [3500, 1.12, undefined]]);
    const lumens = table([{ cctK: 2400, value: 413, cri: 90 }, { cctK: 3000, value: 496, cri: 95 }, { cctK: 3500, value: 568, cri: 85 }], "lm/ft");
    expect(factorsOf({}, { cctK: 3000, cri: 95, outputByCct: lumens })).toEqual([[2400, 0.833, 90], [3000, 1, 95], [3500, 1.145, 85]]);
  });

  it("stays in the column of the row's own CRI, and crosses over where only the other one is made", () => {
    const columns = table([
      { cctK: 2200, cri: 90, value: 0.6 },
      { cctK: 2700, cri: 80, value: 1.12 },
      { cctK: 2700, cri: 90, value: 0.98 },
      { cctK: 3000, cri: 80, value: 1.18 },
      { cctK: 3000, cri: 90, value: 1 },
    ]);
    expect(factorsOf({ outputByCct: columns }, { cctK: 3000, cri: 80 })).toEqual([[2200, 0.508, 90], [2700, 0.949, 80], [3000, 1, 80]]);
    expect(factorsOf({ outputByCct: columns }, { cctK: 3000, cri: 90 })).toEqual([[2200, 0.6, 90], [2700, 0.98, 90], [3000, 1, 90]]);
    // Another LED than the two in the table: nothing to go by.
    expect(factorsOf({ outputByCct: columns }, { cctK: 3000, cri: 95 })).toBeUndefined();
  });

  it("takes the row's own table first, and none for light that changes color or was measured in another", () => {
    const family = { outputByCct: table([{ cctK: 2700, value: 0.9 }, { cctK: 3000, value: 1 }]) };
    const own = table([{ cctK: 2700, value: 0.8 }, { cctK: 3000, value: 1 }]);
    expect(factorsOf(family, { cctK: 3000, outputByCct: own })?.[0]).toEqual([2700, 0.8, undefined]);
    expect(factorsOf(family, { cctK: 3000, colorMode: "warm-dim" })).toBeUndefined();
    expect(factorsOf(family, { cctK: 3500 })).toBeUndefined();
    expect(factorsOf(family, {})).toBeUndefined();
    expect(factorsOf({}, { cctK: 3000 })).toBeUndefined();
  });
});
