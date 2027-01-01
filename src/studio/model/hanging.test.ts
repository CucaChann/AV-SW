import { describe, expect, it } from "vitest";
import { CANOPY, lineOf } from "../catalog/bodies";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { HANGING_BAR, HANGING_TUBE, SHELF_LIGHT } from "../catalog/testing/lines";
import { createCatalog, type LightFamily } from "../catalog/types";
import { ceilingHeightAt } from "../scene/frames";
import { atHeight, cableLength, cablesOf, hangLine, hangRange, lineFrom, lineTo, lowEnough, moveLine, shortestHang, type Line } from "./hanging";
import { addElement, addRun, canReplace, defaultChoice, duplicateSelection, replaceProduct, updateRun } from "./operations";
import { CHANNEL_LIFT } from "./placement";
import { updateRoom } from "./roomChange";
import { TEMPLATES } from "./templates";
import type { CeilingSpec, Element, StudioDocument, Vec3 } from "./types";
import { feet, inches } from "./units";

const [bar, tube, shelfLight] = [HANGING_BAR, HANGING_TUBE, SHELF_LIGHT];
const catalog = createCatalog([...GENERIC_FAMILIES, bar, tube, shelfLight]);
const look = (family: LightFamily) => ({ family, option: family.options[0] });

const piece = (kind: string, place: Partial<Element>): Omit<Element, "id"> => ({ kind, name: kind, wall: null, along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params: {}, finishes: {}, ...place });
const empty = (): StudioDocument => TEMPLATES.find((item) => item.id === "empty")!.build(catalog);
const table = (place: Partial<Element> = {}) => addElement(empty(), piece("table", { params: { width: 2, depth: 1, height: 0.75 }, ...place })).document;
const withCeiling = (document: StudioDocument, ceiling: CeilingSpec) => updateRoom(document, { ceiling });
const at = (from: [number, number], to: [number, number], y = 1.5): Line => ({ start: [from[0], y, from[1]], end: [to[0], y, to[1]] });
const edge = (line: Line, family = bar) => line.start[1] - lineOf(look(family)).before;

describe("how high a line of light hangs", () => {
  it("leaves room to see across a table, and to walk under it elsewhere", () => {
    const document = table();
    expect(edge(hangLine(document, at([-0.6, 0], [0.6, 0]), look(bar)))).toBeCloseTo(inches(65), 6);
    expect(edge(hangLine(document, at([-1, 1.6], [1, 1.6]), look(bar)))).toBeCloseTo(inches(83), 6);
    // It counts as over the table when any of it is.
    expect(edge(hangLine(document, at([-2.4, 0], [-0.8, 0]), look(bar)))).toBeCloseTo(inches(65), 6);
  });

  it("counts from its lower edge, whatever it looks like", () => {
    const hung = hangLine(table(), at([-0.6, 0], [0.6, 0]), look(tube));
    expect(edge(hung, tube)).toBeCloseTo(inches(65), 6);
    expect(hung.start[1] - edge(hung, tube)).toBeCloseTo(0.02, 6);
  });

  it("is always clear of what is under it and of the ceiling", () => {
    const document = table();
    const [low, high] = hangRange(document, at([-0.6, 0], [0.6, 0]), look(bar));
    expect(low - lineOf(look(bar)).before).toBeGreaterThan(0.75);
    expect(high + lineOf(look(bar)).behind + CANOPY.height).toBeLessThan(document.room.height);
    expect(high).toBeCloseTo(document.room.height - shortestHang(look(bar)), 9);
    // Only the table counts for it, not what stands beside.
    expect(hangRange(document, at([-0.6, 1], [0.6, 1]), look(bar))[0]).toBeLessThan(0.1);
  });

  it("stays below the lowest ceiling above it", () => {
    const tray = withCeiling(empty(), { type: "tray", border: 0.6, rise: 0.2, trough: 0.14, lip: 0.07 });
    const { width, height } = tray.room;
    const [inTray, across] = [at([-0.5, 0], [0.5, 0], 9), at([0, 0], [width / 2 - 0.1, 0], 9)];
    expect(lowEnough(tray.room, inTray, look(bar))).toBeCloseTo(height + 0.2 - shortestHang(look(bar)), 6);
    expect(lowEnough(tray.room, across, look(bar))).toBeCloseTo(height - shortestHang(look(bar)), 6);
    expect(lowEnough(tray.room, atHeight(across, 1.5), look(bar))).toBe(1.5);
  });
});

describe("drawing a line of light", () => {
  it("starts on the middle line of the table when it is close to it", () => {
    const document = table({ x: 0.4, z: -0.3, rotation: 30 });
    const turn = (30 * Math.PI) / 180;
    const own = (along: number, aside: number): [number, number] => [0.4 + along * Math.cos(turn) + aside * Math.sin(turn), -0.3 - along * Math.sin(turn) + aside * Math.cos(turn)];
    const near = lineFrom(document, own(-0.7, 0.08));
    const wanted = own(-0.7, 0);
    near.forEach((value, i) => expect(value).toBeCloseTo(wanted[i], 6));
    expect(lineFrom(document, own(-0.7, 0.3))).toEqual(own(-0.7, 0.3));
    expect(lineFrom(document, [-1.9, 1.7])).toEqual([-1.9, 1.7]);
  });

  it("runs straight along the table, and ends as far from its middle as it began", () => {
    const document = table({ x: 0.4, z: -0.3 });
    const end = lineTo(document, [-0.3, -0.3], [1.05, -0.1]);
    expect(end[0]).toBeCloseTo(1.1, 6);
    expect(end[1]).toBeCloseTo(-0.3, 6);
    // Farther off it is as long as it was drawn, in whole inches.
    const long = lineTo(document, [-0.3, -0.3], [0.62, -0.25])[0] + 0.3;
    expect(Math.abs(long / inches(1) - Math.round(long / inches(1)))).toBeLessThan(1e-6);
    expect(Math.abs(long - 0.92)).toBeLessThan(inches(0.51));
  });

  it("runs along the room where there is no table, and stops at the wall", () => {
    const document = empty();
    const { width } = document.room;
    const end = lineTo(document, [0, 1], [9, 1.4]);
    expect(end[1]).toBe(1);
    expect(end[0]).toBeLessThan(width / 2);
    expect(end[0]).toBeGreaterThan(width / 2 - 0.05);
  });
});

describe("moving a line of light", () => {
  it("lines up with the middle of the table below, and keeps its height", () => {
    const document = table();
    const { line: moved, guides } = moveLine(document, at([-0.5, 1.4], [0.5, 1.4], 1.7), [0.03, 0, -1.35], look(bar), true);
    expect(moved.start.map((value) => Number(value.toFixed(6)))).toEqual([-0.5, 1.7, 0]);
    expect(moved.end.map((value) => Number(value.toFixed(6)))).toEqual([0.5, 1.7, 0]);
    expect(guides).toHaveLength(2);
    // Without snapping, as the arrow keys do it, it goes exactly where it is sent.
    expect(moveLine(document, at([-0.5, 1.4], [0.5, 1.4], 1.7), [0.03, 0, -1.35], look(bar)).line.start[2]).toBeCloseTo(0.05, 6);
  });

  it("goes up where something higher is under it, and stays inside the room", () => {
    const document = addElement(empty(), piece("table", { params: { width: 2, depth: 1, height: 1.1 } })).document;
    const low = at([-0.5, 1.4], [0.5, 1.4], 0.9);
    const over = moveLine(document, low, [0, 0, -1.4], look(bar)).line;
    expect(edge(over)).toBeGreaterThan(1.1);
    const aside = moveLine(document, low, [30, 0, 0], look(bar)).line;
    expect(aside.end[0]).toBeLessThan(document.room.width / 2);
    expect(aside.end[0] - aside.start[0]).toBeCloseTo(1, 6);
    expect(aside.start[1]).toBe(0.9);
  });
});

describe("the cables of a line of light", () => {
  const { room } = empty();

  it("go straight up from its back to the ceiling, more of them the longer it is", () => {
    for (const [long, count] of [[0.2, 1], [0.6, 2], [2, 2], [2.4, 3], [4, 4]]) {
      const cables = cablesOf(room, at([-long / 2, 0], [long / 2, 0], 1.6), look(bar));
      expect(cables, `${long} m`).toHaveLength(count);
      for (const { foot, top } of cables) {
        expect([foot[0], foot[2]]).toEqual([top[0], top[2]]);
        expect(top[1]).toBeCloseTo(room.height, 9);
        expect(foot[1]).toBeCloseTo(1.6 + lineOf(look(bar)).behind, 9);
        expect(Math.abs(foot[0])).toBeLessThan(long / 2);
      }
      const gaps = cables.slice(1).map(({ foot }, i) => foot[0] - cables[i].foot[0]);
      expect(Math.max(0, ...gaps)).toBeLessThanOrEqual(1.83 + 1e-9);
      expect(cableLength(cables)).toBeCloseTo(room.height - 1.6 - lineOf(look(bar)).behind, 9);
    }
  });

  it("keep their canopies off the edge of a tray, and reach up to every height", () => {
    const tray = withCeiling(empty(), { type: "tray", border: 0.6, rise: 0.2, trough: 0.14, lip: 0.07 });
    const lip = tray.room.width / 2 - 0.6;
    for (const shift of [-0.06, -0.02, 0, 0.03, 0.05]) {
      const cables = cablesOf(tray.room, at([lip - 1 + shift, 0], [lip + 0.15 + shift, 0], 1.6), look(bar));
      const heights = cables.map(({ top }) => top[1]);
      for (const { top } of cables) {
        for (const aside of [-0.9, 0.9]) expect(ceilingHeightAt(tray.room, top[0] + aside * CANOPY.radius, top[2]), `${shift}`).toBeCloseTo(top[1], 9);
      }
      expect(cableLength(cables)).toBeCloseTo(Math.max(...heights) - 1.6 - lineOf(look(bar)).behind, 9);
    }
  });
});

describe("swapping and copying lines that hang", () => {
  const onCeiling = (document: StudioDocument, family: LightFamily, from: Vec3 = [-0.6, 0, 0], to: Vec3 = [0.6, 0, 0]) => {
    const y = document.room.height - CHANNEL_LIFT;
    const { document: next, id } = addRun(document, { product: defaultChoice(family), start: [from[0], y, from[2]], end: [to[0], y, to[2]], normal: [0, -1, 0], zoneId: document.zones[0].id });
    return { document: updateRun(next, id, { roll: 20 }), id };
  };
  const runIn = (document: StudioDocument, id: string) => document.runs.find((item) => item.id === id)!;

  it("lowers what comes to hang, and takes it back up to the ceiling", () => {
    const { document, id } = onCeiling(table(), shelfLight);
    const hung = replaceProduct(document, [id], defaultChoice(bar), catalog);
    expect(edge(runIn(hung, id))).toBeCloseTo(inches(65), 6);
    expect(runIn(hung, id).roll).toBe(0);
    const back = runIn(replaceProduct(hung, [id], defaultChoice(shelfLight), catalog), id);
    expect([back.start[1], back.end[1]]).toEqual([1, 1].map(() => expect.closeTo(document.room.height - CHANNEL_LIFT, 9)));
  });

  it("keeps the lower edge where it is when one that hangs takes the place of another", () => {
    const { document, id } = onCeiling(table(), shelfLight);
    const hung = replaceProduct(document, [id], defaultChoice(bar), catalog);
    const other = replaceProduct(hung, [id], defaultChoice(tube), catalog);
    expect(edge(runIn(other, id), tube)).toBeCloseTo(edge(runIn(hung, id)), 9);
  });

  it("doesn't hang anything in millwork, on a wall or under a shelf", () => {
    const base = empty();
    const { room, zones } = base;
    const run = { id: "r", tag: "L1", product: defaultChoice(shelfLight), zoneId: zones[0].id, roll: 0, led: "full" as const, ledLength: null, notes: "", slotId: null };
    const places = {
      wall: { ...run, start: [-1, 1.5, -room.depth / 2 + CHANNEL_LIFT] as Vec3, end: [1, 1.5, -room.depth / 2 + CHANNEL_LIFT] as Vec3, normal: [0, 0, 1] as Vec3 },
      shelf: { ...run, start: [-1, 1.5, 0] as Vec3, end: [1, 1.5, 0] as Vec3, normal: [0, -1, 0] as Vec3 },
      millwork: { ...run, slotId: "cabinet/edge", start: [-1, room.height - 0.01, 0] as Vec3, end: [1, room.height - 0.01, 0] as Vec3, normal: [0, -1, 0] as Vec3 },
    };
    for (const [name, place] of Object.entries(places)) {
      expect(canReplace(base, place, defaultChoice(bar), catalog), name).toBe(false);
      expect(canReplace(base, place, defaultChoice(catalog.get("generic-linear")!), catalog), name).toBe(true);
      const document = { ...base, runs: [place] };
      expect(replaceProduct(document, ["r"], defaultChoice(bar), catalog), name).toBe(document);
    }
  });

  it("puts a copy beside the first, at the same height", () => {
    const { document, id } = onCeiling(table(), shelfLight);
    const hung = replaceProduct(document, [id], defaultChoice(bar), catalog);
    const { document: both, selection } = duplicateSelection(hung, { kind: "run", id }, catalog);
    const [first, second] = [runIn(both, id), runIn(both, selection!.id)];
    expect(second.start[1]).toBeCloseTo(first.start[1], 9);
    expect(Math.hypot(second.start[0] - first.start[0], second.start[2] - first.start[2])).toBeGreaterThan(0.1);
  });
});

describe("a line of light when the room changes", () => {
  const hung = () => {
    const document = empty();
    return addRun(document, { product: defaultChoice(bar), start: [-0.6, 1.7, 0], end: [0.6, 1.7, 0], normal: [0, -1, 0], zoneId: document.zones[0].id });
  };

  it("keeps its height under another ceiling, and both ends level", () => {
    const { document, id } = hung();
    const { width } = document.room;
    // A tray that only one of its ends is under.
    const tray = updateRoom(document, { ceiling: { type: "tray", border: width / 2 - 0.2, rise: 0.2, trough: 0.1, lip: 0.07 } });
    for (const next of [updateRoom(document, { height: feet(10) }), tray]) {
      const { start, end } = next.runs.find((item) => item.id === id)!;
      expect([start[1], end[1]]).toEqual([1.7, 1.7]);
    }
  });

  it("comes down with a ceiling that is lower than it, and hangs from it still when that goes up again", () => {
    const { document, id } = hung();
    const low = updateRoom(document, { height: 1.6 });
    const run = low.runs.find((item) => item.id === id)!;
    expect(run.start[1]).toBeCloseTo(1.5, 9);
    expect(run.end[1]).toBeCloseTo(1.5, 9);
    expect(updateRoom(low, { height: 2.7 }).runs.find((item) => item.id === id)!.start[1]).toBeCloseTo(1.5, 9);
  });
});
