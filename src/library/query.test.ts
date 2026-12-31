import { describe, expect, it } from "vitest";
import { lightOutput } from "./query";
import type { Photometry } from "./schema";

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
