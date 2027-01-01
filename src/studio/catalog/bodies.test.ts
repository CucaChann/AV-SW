import { describe, expect, it } from "vitest";
import { cylinderOf, lieOf, middleOfRow, railOf, rowOf, type Shape } from "./bodies";
import { GENERIC_FAMILIES } from "./generic";
import { BAR_ROW, BARE_ROW, BOX_ROW, HEAD_ROW, LAMP_ROW, LEANING_BAR, LEANING_ROW, ROWS, TRIM_ROW } from "./testing/rows";
import type { LightFamily, PrintedRow } from "./types";

const first = (family: LightFamily): Shape => ({ family, option: family.options[0] });
const last = (family: LightFamily): Shape => ({ family, option: family.options[family.options.length - 1] });
const millimeters = (places: number[]) => places.map((place) => Math.round(place * 1000));
/** A bar with only its sizes on the sheet. */
const plain = (length: number, row: Partial<PrintedRow>, change: Partial<LightFamily> = {}): Shape => {
  const family: LightFamily = { ...LEANING_BAR, size: { width: length }, row: { kind: "cells", ...row }, ...change };
  return first(family);
};

describe("where the cells of a light are", () => {
  it("shares the length of a trim between them", () => {
    const row = rowOf(first(TRIM_ROW))!;
    expect(millimeters(row.places)).toEqual([-58, -19, 19, 58]);
    expect(row.pitch * 4 + row.rim * 2).toBeCloseTo(0.168, 9);
    expect(row.across + row.rim * 2).toBeCloseTo(0.05, 9);
    // Without a flange they reach from edge to edge.
    expect(rowOf(first(BARE_ROW))!.pitch * 4).toBeCloseTo(0.111 - 0.0012, 9);
  });

  it("leaves a wide flange around cells that are smaller than the trim", () => {
    const row = rowOf(first(LEANING_ROW))!;
    expect(row.across).toBe(0.0206);
    expect(row.pitch * 4).toBeCloseTo(0.111, 3);
    expect(middleOfRow(row)).toBeCloseTo(0, 9);
  });

  it("puts them at one end of a box that they don't fill, and in the middle of one that they do", () => {
    const [half, full] = [rowOf(first(BOX_ROW))!, rowOf({ ...first(BOX_ROW), option: { ...BOX_ROW.options[0], cells: 4 } })!];
    expect(half.pitch).toBeCloseTo(full.pitch, 3);
    expect(half.places[0] - half.pitch / 2).toBeGreaterThan(-0.002);
    expect(half.places[1] + half.pitch / 2).toBeCloseTo(0.084 - half.rim, 9);
    expect(full.pitch * 4 + full.rim * 2).toBeCloseTo(0.168, 9);
    expect(middleOfRow(full)).toBeCloseTo(0, 9);
  });

  it("puts a lamp or a head at each end", () => {
    expect(millimeters(rowOf(first(LAMP_ROW))!.places)).toEqual([-27, 27]);
    const heads = rowOf(first(HEAD_ROW))!;
    expect(millimeters(heads.places)).toEqual([-55, 55]);
    expect(heads.across).toBe(0.09);
  });

  it("goes by the distance that two lengths of a bar give, with the driver beside the cells", () => {
    for (const version of [first(BAR_ROW), last(BAR_ROW)]) {
      const row = rowOf(version)!;
      expect(row.places).toHaveLength(version.option.cells!);
      expect(row.pitch).toBe(0.0125);
      expect(row.places[0] - row.pitch / 2 - (row.rim - row.length / 2)).toBeCloseTo(0.1 - row.rim * 2, 9);
    }
  });

  it("fills a bar whose cells nobody counted with cells that are about as long as they are wide", () => {
    for (const length of [0.12, 0.3, 0.84, 1.2]) {
      const row = rowOf(plain(length, { short: 0.02 }))!;
      expect(row.pitch / row.across).toBeGreaterThan(0.8);
      expect(row.pitch / row.across).toBeLessThan(1.1);
      expect(row.places.length * row.pitch).toBeCloseTo(length - row.rim * 2, 9);
    }
    // The opening of a cell says how far apart they are where it is printed.
    expect(rowOf(plain(0.838, { short: 0.02 }, { aperture: 0.01984 }))!.places).toHaveLength(31);
  });

  it("is only there where a sheet shows one, and never for what is sold by the foot or hangs", () => {
    expect(GENERIC_FAMILIES.flatMap((family) => family.options.map((option) => rowOf({ family, option }))).every((row) => row === null)).toBe(true);
    for (const form of ["linear", "pendant-bar", "step"] as const) expect(rowOf({ family: TRIM_ROW, option: { ...TRIM_ROW.options[0], form } })).toBeNull();
    expect(rowOf({ family: { ...TRIM_ROW, size: undefined }, option: TRIM_ROW.options[0] })).toBeNull();
  });

  it("keeps every cell inside of the body, side by side", () => {
    for (const [family, version] of ROWS.flatMap((family) => [[family, first(family)], [family, last(family)]] as const)) {
      const row = rowOf(version)!;
      const end = row.kind === "cells" ? row.pitch / 2 : row.across / 2;
      expect(Math.abs(row.places[0]) + end, family.id).toBeLessThanOrEqual(row.length / 2 + 1e-9);
      expect(Math.abs(row.places[row.places.length - 1]) + end, family.id).toBeLessThanOrEqual(row.length / 2 + 1e-9);
      row.places.slice(1).forEach((place, i) => expect(place - row.places[i], family.id).toBeCloseTo(row.pitch, 9));
      if (row.kind !== "cells") expect(row.pitch, family.id).toBeGreaterThanOrEqual(row.across * 0.9);
      if (row.kind !== "heads") expect(row.across, family.id).toBeLessThanOrEqual(row.width);
    }
  });
});

describe("how high a cylinder is", () => {
  const family = GENERIC_FAMILIES.find(({ id }) => id === "generic-pendant-cylinder")!;
  const highOf = (size: LightFamily["size"]) => cylinderOf(first({ ...family, size })).height;

  it("is what the maker prints, however wide it is", () => {
    expect(highOf({ width: 0.1, height: 0.31 })).toBe(0.31);
    expect(highOf({ width: 0.56, height: 0.31 })).toBe(0.31);
  });

  it("is that of a disc for a wide one whose maker prints no height", () => {
    expect(highOf({ width: 0.1 })).toBe(0.2);
    expect(highOf({ width: 0.25 })).toBe(0.2);
    expect(highOf({ width: 0.56 })).toBeLessThan(0.1);
  });
});

describe("what a long light takes up", () => {
  it("lies across its heading when it is a row, and along it when it is a bar on cables", () => {
    expect(lieOf(first(BOX_ROW))).toEqual({ length: 0.168, width: 0.05, across: true });
    // As wide as its cylinders, which are wider than their plate.
    expect(lieOf(first(HEAD_ROW))).toEqual({ length: 0.2, width: 0.09, across: true });
    const bar = lieOf(last(BAR_ROW))!;
    expect(bar.length).toBe(railOf({ length: 0.4 }));
    expect(bar.length).toBeGreaterThan(0.4);
    const byId = (id: string) => first(GENERIC_FAMILIES.find((family) => family.id === id)!);
    expect(lieOf(byId("generic-pendant-bar"))!.across).toBe(false);
    expect(lieOf(byId("generic-downlight"))).toBeNull();
  });
});
