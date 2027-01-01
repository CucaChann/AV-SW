import { describe, expect, it } from "vitest";
import { barOf, cylinderOf, depthOf, extentOf, lieOf, reachOf, shortestDrop, TRACK } from "../catalog/bodies";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { BAR_ROW, BOX_ROW, HEAD_ROW, ROWS, TRIM_ROW } from "../catalog/testing/rows";
import { CEILING_RING, HOOP, LOOP, UPRIGHT } from "../catalog/testing/tubes";
import { createCatalog, type LightOption } from "../catalog/types";
import { depthInside } from "../plan/geometry";
import { HOUSES } from "../plan/testing/houses";
import { buildScene } from "../scene/build";
import { ELEMENTS } from "../scene/elements";
import { ceilingHeightAt, elementFrame } from "../scene/frames";
import { shellOf } from "../scene/shell";
import { Draft } from "./draft";
import { startFromPlan } from "./fromPlan";
import { addElement, addFixtures, defaultChoice, duplicateSelection, replaceProduct } from "./operations";
import { dragElement, dragFixture, dragOnCeiling, dropRange, elementSize, fitAt, gapToDevice, holdPiece, mountAccepts, movedTo, nudgeElement, nudgeFixture, pieceRange, placeFixtureAt, planeHit, slideRun, slideTo, snapCeiling, wallDistances } from "./placement";
import { TEMPLATES } from "./templates";
import type { CeilingSpec, Element, Fixture, StudioDocument } from "./types";
import { inches } from "./units";

const catalog = createCatalog([...GENERIC_FAMILIES, CEILING_RING, HOOP, LOOP, UPRIGHT, ...ROWS]);
const empty = (): StudioDocument => TEMPLATES.find((item) => item.id === "empty")!.build(catalog);
const family = (id: string) => catalog.get(id)!;

describe("planeHit", () => {
  it("finds the point on a ceiling and ignores planes behind the eye", () => {
    const hit = planeHit({ origin: [0, 1.6, 0], direction: [0.6, 0.8, 0] }, [0, 2.4, 0], [0, -1, 0])!;
    expect(hit[0]).toBeCloseTo(0.6, 6);
    expect(hit[1]).toBeCloseTo(2.4, 6);
    expect(planeHit({ origin: [0, 1.6, 0], direction: [0, -1, 0] }, [0, 2.4, 0], [0, -1, 0])).toBeNull();
    expect(planeHit({ origin: [0, 1.6, 0], direction: [1, 0, 0] }, [0, 2.4, 0], [0, -1, 0])).toBeNull();
  });
});

describe("placing fixtures", () => {
  it("only mounts where the fixture can go", () => {
    expect(mountAccepts("ceiling", [0, -1, 0])).toBe(true);
    expect(mountAccepts("ceiling", [0, 0, 1])).toBe(false);
    expect(mountAccepts("wall", [0, 0, 1])).toBe(true);
    expect(mountAccepts("floor", [0, 1, 0])).toBe(true);
    const doc = empty();
    const down = family("generic-downlight");
    expect(placeFixtureAt(doc, down, down.options[0], defaultChoice(down), { point: [0.5, 1, -2], normal: [0, 0, 1] })).toBeNull();
  });

  it("turns a wall washer toward the nearest wall", () => {
    const doc = empty();
    const washer = family("generic-wall-washer");
    const { height, depth } = doc.room;
    const placed = placeFixtureAt(doc, washer, washer.options[0], defaultChoice(washer), { point: [0.4, height, -depth / 2 + 0.9], normal: [0, -1, 0] })!;
    expect(placed.heading).toBeCloseTo(0, 6);
    expect(placed.position[1]).toBeCloseTo(height, 6);
    const east = placeFixtureAt(doc, washer, washer.options[0], defaultChoice(washer), { point: [doc.room.width / 2 - 0.8, height, 0.4], normal: [0, -1, 0] })!;
    expect(east.heading).toBeCloseTo(90, 6);
  });

  it("starts a washer at the maker's tilt, and leaves a fixed head straight", () => {
    const doc = empty();
    const track = family("generic-track");
    const citation = { title: "Sheet", url: "https://example.com", locator: "p. 4" };
    const tilt = (change: Partial<LightOption>) =>
      placeFixtureAt(doc, track, { ...track.options[0], ...change }, defaultChoice(track), { point: [0.4, doc.room.height, 0.9], normal: [0, -1, 0] })!.tilt;
    expect(tilt({})).toBe(30);
    expect(tilt({ aims: false })).toBe(0);
    expect(tilt({ distribution: "wall-wash" })).toBe(0);
    expect(tilt({ distribution: "wall-wash", wallWash: { tiltDeg: 15, citation } })).toBe(15);
    expect(tilt({ distribution: "wall-wash", wallWash: { tiltDeg: 15, citation }, aims: false })).toBe(0);
  });

  it("lines up with neighbours and shows why", () => {
    const doc = empty();
    const down = family("generic-downlight");
    const first = placeFixtureAt(doc, down, down.options[0], defaultChoice(down), { point: [1.2, doc.room.height, 0.9], normal: [0, -1, 0] })!;
    const withOne: StudioDocument = {
      ...doc,
      fixtures: [{ id: "a", tag: "D1", product: first.product, mount: "ceiling", position: first.position, normal: first.normal, tilt: 0, heading: 0, drop: 0, zoneId: doc.zones[0].id, notes: "" }],
    };
    const snapped = snapCeiling(withOne, first.position[0] + 0.04, -0.7);
    expect(snapped.x).toBeCloseTo(first.position[0], 9);
    expect(snapped.guides).toHaveLength(1);
    // The fixture being dragged never snaps to itself.
    expect(snapCeiling(withOne, first.position[0] + 0.04, -0.7, "a").guides).toHaveLength(0);
  });

  it("keeps fixtures on their surface while dragging", () => {
    const doc = empty();
    const { width, depth, height } = doc.room;
    const base = { id: "a", tag: "D1", product: defaultChoice(family("generic-downlight")), tilt: 0, heading: 0, drop: 0, zoneId: doc.zones[0].id, notes: "" };
    const ceiling = dragFixture(doc, { ...base, mount: "ceiling", position: [0, height, 0], normal: [0, -1, 0] }, [99, 5, -99]).patch.position!;
    expect(ceiling[0]).toBeLessThan(width / 2);
    expect(ceiling[1]).toBeCloseTo(height, 9);
    expect(ceiling[2]).toBeGreaterThan(-depth / 2);
    const wall = dragFixture(doc, { ...base, mount: "wall", position: [0.3, 1.6, -depth / 2], normal: [0, 0, 1] }, [0.777, 1.51, -depth / 2]).patch.position!;
    expect(wall[2]).toBe(-depth / 2);
    expect(wall[0] / 0.0254).toBeCloseTo(Math.round(wall[0] / 0.0254), 6);
  });
});

describe("lights that hang, and lights in a wall or in the floor", () => {
  const look = (id: string) => ({ family: family(id), option: family(id).options[0] });
  const put = (doc: StudioDocument, id: string, point: [number, number, number], normal: [number, number, number]) => {
    const { family: light, option } = look(id);
    return placeFixtureAt(doc, light, option, defaultChoice(light), { point, normal });
  };
  const down: [number, number, number] = [0, -1, 0];
  const up: [number, number, number] = [0, 1, 0];
  const PENDANTS = ["generic-pendant-globe", "generic-pendant-cone", "generic-pendant-cylinder"];
  const edgeOf = (id: string, { position, drop }: { position: [number, number, number]; drop?: number }) => position[1] - drop! - extentOf(look(id)).below;
  const piece = (kind: Element["kind"], params: Record<string, number>, at: Partial<Element> = {}): Omit<Element, "id"> => ({
    kind, name: kind, wall: null, along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params, finishes: {}, ...at,
  });
  const withTable = (at: Partial<Element> = {}) => addElement(empty(), piece("table", { width: 2, depth: 1, height: 0.75 }, at)).document;
  const tableTop = 0.75;
  const asFixture = (doc: StudioDocument, id: string, placed: NonNullable<ReturnType<typeof put>>): Fixture => {
    const { guides: _guides, ...rest } = placed;
    return { id: "p", tag: "P1", tilt: 0, heading: 0, drop: 0, zoneId: doc.zones[0].id, notes: "", ...rest };
  };

  it("hangs so that people can walk under it, and lower over a table", () => {
    for (const id of PENDANTS) {
      const open = empty();
      expect(edgeOf(id, put(open, id, [0, open.room.height, 0], down)!), id).toBeCloseTo(2.1, 1);
      const doc = withTable({ rotation: 90 });
      const over = put(doc, id, [0.3, doc.room.height, 0.7], down)!;
      expect(edgeOf(id, over), id).toBeCloseTo(tableTop + 0.9, 1);
      // Beside the turned table it is out of the way again.
      expect(edgeOf(id, put(doc, id, [0.8, doc.room.height, 0], down)!), id).toBeCloseTo(2.1, 1);
    }
  });

  it("measures from the top itself, not from what is on it", () => {
    const set = addElement(empty(), piece("table", { width: 2, depth: 1, height: 0.75, set: 1 })).document;
    const both = addElement(set, piece("plinth", { width: 0.1, depth: 0.1, height: 0.3 }, { elevation: 0.75 })).document;
    const seated = addElement(set, { ...piece("model", {}), modelId: "dining-chair-tufted" }).document;
    for (const doc of [set, both, seated]) {
      expect(edgeOf("generic-pendant-globe", put(doc, "generic-pendant-globe", [0, doc.room.height, 0], down)!)).toBeCloseTo(1.65, 1);
    }
    const styled = addElement(empty(), piece("island", { width: 2.4, depth: 1, styled: 1 })).document;
    const { height } = elementSize({ ...styled.elements[styled.elements.length - 1], params: { width: 2.4, depth: 1, styled: 0 } }, styled.room);
    const chair = addElement(empty(), { ...piece("model", {}), modelId: "bar-stool-barrel" }).document;
    expect(edgeOf("generic-pendant-globe", put(chair, "generic-pendant-globe", [0, chair.room.height, 0], down)!)).toBeCloseTo(2.1, 1);
    expect(edgeOf("generic-pendant-globe", put(styled, "generic-pendant-globe", [0, styled.room.height, 0], down)!)).toBeCloseTo(height + 0.9, 1);
  });

  it("turns a long bar along the table, and looks only at what is really below it", () => {
    const id = "generic-pendant-bar";
    const table = addElement(empty(), piece("table", { width: 2, depth: 1, height: 0.75 }, { rotation: 90 })).document;
    const over = put(table, id, [0, table.room.height, 0], down)!;
    expect(over.heading! % 180).toBe(0);
    expect(edgeOf(id, over)).toBeCloseTo(1.65, 1);
    // A tall cabinet beside the table, closer than the bar is long.
    const beside = addElement(table, piece("plinth", { width: 0.4, depth: 0.4, height: 1.5 }, { x: 0.8 })).document;
    const [, along] = dropRange(beside, over.position, look(id), 0);
    const [, across] = dropRange(beside, over.position, look(id), 90);
    expect(beside.room.height - along).toBeLessThan(0.85);
    expect(beside.room.height - across).toBeGreaterThan(1.5);
  });

  it("hangs as low as it can under a ceiling that is too low for that, and never in what is under it", () => {
    const doc = withTable();
    const low: StudioDocument = { ...doc, room: { ...doc.room, height: 2.13 } };
    for (const id of PENDANTS) {
      const placed = put({ ...empty(), room: { ...doc.room, height: 2.13 } }, id, [1.4, 2.13, 1], down)!;
      expect(placed.drop, id).toBeCloseTo(shortestDrop(look(id)), 6);
      const [least, most] = dropRange(low, [0, 2.13, 0], look(id));
      expect(least).toBeLessThan(most);
      expect(2.13 - most - extentOf(look(id)).below, id).toBeGreaterThan(tableTop);
    }
  });

  it("keeps its height when it is dragged under another ceiling or off the table", () => {
    const tray: CeilingSpec = { type: "tray", border: 1, rise: 0.3, trough: 0, lip: 0 };
    const flat = empty();
    const doc: StudioDocument = { ...flat, room: { ...flat.room, ceiling: tray } };
    const id = "generic-pendant-globe";
    const { width, height } = doc.room;
    const start = asFixture(doc, id, put(doc, id, [width / 2 - 0.5, height, 0], down)!);
    const { patch } = dragFixture(doc, start, [0, height, 0], look(id));
    expect(patch.position![1]).toBeCloseTo(height + 0.3, 6);
    expect(edgeOf(id, { position: patch.position!, drop: patch.drop })).toBeCloseTo(edgeOf(id, start), 6);
  });

  it("puts a step light low on a wall, and in the floor what shines up", () => {
    const doc = empty();
    const { depth } = doc.room;
    const step = put(doc, "generic-step", [0.4, 1.5, -depth / 2], [0, 0, 1])!;
    expect([step.mount, step.position[2]]).toEqual(["wall", -depth / 2]);
    expect(step.position[1]).toBeCloseTo(0.3, 2);
    // Whoever clicks low means that height.
    expect(put(doc, "generic-step", [0.4, 0.15, -depth / 2], [0, 0, 1])!.position[1]).toBeCloseTo(0.15, 1);
    const buried = put(doc, "generic-in-ground", [0.4, 0, 0.6], up)!;
    expect([buried.mount, buried.inFloor, buried.position[1]]).toEqual(["floor", true, 0]);
    expect(put(doc, "generic-in-ground", [0.4, 0.75, 0.6], up)).toBeNull();
    expect(put(doc, "generic-in-ground", [0.4, 1, -depth / 2], [0, 0, 1])).toBeNull();
    // A lamp may stand on that table.
    expect(put(doc, "generic-table-lamp", [0.4, 0.75, 0.6], up)!.inFloor).toBeUndefined();
  });

  it("keeps a wall light clear of the floor, the ceiling and the next wall", () => {
    const doc = empty();
    const { width, depth, height } = doc.room;
    const id = "generic-wall-cylinder";
    const { height: long } = cylinderOf(look(id));
    const start = asFixture(doc, id, put(doc, id, [0.4, 1.6, -depth / 2], [0, 0, 1])!);
    for (const [x, y] of [[99, 99], [-99, -99]]) {
      const [px, py, pz] = dragFixture(doc, start, [x, y, -depth / 2], look(id)).patch.position!;
      expect(pz).toBe(-depth / 2);
      expect(width / 2 - Math.abs(px)).toBeGreaterThan(cylinderOf(look(id)).radius);
      expect(py - long / 2).toBeGreaterThan(0);
      expect(py + long / 2).toBeLessThan(height);
    }
  });
});

describe("dragging elements", () => {
  const size = { width: 1, height: 1, depth: 0.5 };
  const base: Element = { id: "e", kind: "art", name: "Art", wall: "north", along: 0.5, x: 0, z: 0, rotation: 0, elevation: 1.2, params: {}, finishes: {} };

  it("moves the way the pointer moves on every wall", () => {
    const { room } = empty();
    for (const wall of ["north", "east", "south", "west"] as const) {
      const start = { ...base, wall };
      const before = elementFrame(room, start).origin;
      const delta: [number, number, number] = wall === "north" || wall === "south" ? [0.508, 0, 0] : [0, 0, 0.508];
      const move = dragElement(room, start, delta, size);
      const after = elementFrame(room, { ...start, ...move }).origin;
      expect(after[0] - before[0]).toBeCloseTo(delta[0], 1);
      expect(after[2] - before[2]).toBeCloseTo(delta[2], 1);
    }
  });

  it("stops at the ends of the wall and under the ceiling", () => {
    const { room } = empty();
    const move = dragElement(room, base, [50, 50, 0], size);
    expect(move.along).toBeCloseTo(room.width / 2 - 0.5, 6);
    expect(move.elevation).toBeLessThanOrEqual(room.height - 1 + 1e-6);
  });

  it("keeps turned furniture inside the room", () => {
    const { room } = empty();
    const chair: Element = { ...base, kind: "model", modelId: "x", wall: null, rotation: 90, elevation: 0 };
    const move = dragElement(room, chair, [50, 0, 50], size);
    // Turned a quarter, its depth points along x.
    expect(move.x).toBeCloseTo(room.width / 2 - 0.25, 6);
    expect(move.z).toBeCloseTo(room.depth / 2 - 0.5, 6);
  });
});

describe("moving a light by numbers and arrow keys", () => {
  const { room: flat } = empty();
  const room = { ...flat, ceiling: { type: "tray" as const, border: 0.6, rise: 0.3, trough: 0.15, lip: 0.07 } };
  const light = (position: [number, number, number], normal: [number, number, number]) =>
    ({ id: "a", tag: "D1", product: defaultChoice(family("generic-downlight")), mount: "ceiling", position, normal, tilt: 0, heading: 0, drop: 0, zoneId: "", notes: "" }) as const;
  const edge = room.width / 2 - 0.6;

  it("follows the ceiling only when the light is on it", () => {
    const up = light([edge - 0.01, room.height + 0.3, 0], [0, -1, 0]);
    expect(slideTo(room, up, edge + 0.2, 0)).toEqual([edge + 0.2, room.height, 0]);
    expect(nudgeFixture(room, up, [0.0254, 0, 0])[1]).toBeCloseTo(ceilingHeightAt(room, edge + 0.0154, 0));
    const under = light([edge - 0.01, 1.44, 0], [0, -1, 0]);
    expect(slideTo(room, under, edge + 0.2, 0.1)).toEqual([edge + 0.2, 1.44, 0.1]);
    expect(nudgeFixture(room, under, [0.0254, 0, 0])).toEqual([edge - 0.01 + 0.0254, 1.44, 0]);
  });

  it("stays on its wall, and stops before the next wall and the ceiling", () => {
    const sconce = light([0.3, 1.6, -room.depth / 2], [0, 0, 1]);
    expect(nudgeFixture(room, sconce, [0.0254, 0, 0.5])).toEqual([0.3 + 0.0254, 1.6, -room.depth / 2]);
    const [x, y, z] = nudgeFixture(room, sconce, [99, 99, 99]);
    expect(x).toBeLessThan(room.width / 2);
    expect(y).toBeLessThan(room.height);
    expect(z).toBe(-room.depth / 2);
    expect(nudgeFixture(room, light([0, room.height + 0.3, 0], [0, -1, 0]), [-99, 0, 0])[0]).toBeGreaterThan(-room.width / 2);
    // One that was put closer to the wall by hand doesn't jump away from it.
    const close = light([0.03 - room.width / 2, room.height, 0], [0, -1, 0]);
    expect(nudgeFixture(room, close, [0, 0, 0.0254])).toEqual([0.03 - room.width / 2, room.height, 0.0254]);
  });
});

describe("the body of a light", () => {
  const doc = empty();
  const tray: StudioDocument = { ...doc, room: { ...doc.room, ceiling: { type: "tray", border: 0.6, rise: 0.3, trough: 0.15, lip: 0.07 } } };
  const look = (id: string) => ({ family: family(id), option: family(id).options[0] });
  /** The room with one light hung at a point of the ceiling. */
  const hung = (from: StudioDocument, id: string, x: number, z: number) => {
    const placed = placeFixtureAt(from, family(id), family(id).options[0], defaultChoice(family(id)), { point: [x, ceilingHeightAt(from.room, x, z), z], normal: [0, -1, 0] })!;
    return addFixtures({ ...from, fixtures: [] }, [placed]).document;
  };
  const edge = (from: StudioDocument, id: string) => {
    const { position, drop } = from.fixtures[0];
    return position[1] - drop - extentOf(look(id)).below;
  };

  it("stays out of the wall when its place is typed", () => {
    const from = hung(doc, "generic-pendant-ring", 0, 0);
    const [fixture] = from.fixtures;
    const { radius } = extentOf(look("generic-pendant-ring"));
    const [x] = fitAt(doc.room, fixture, -doc.room.width / 2 + 0.03, 0, look("generic-pendant-ring"));
    expect(x - radius).toBeCloseTo(-doc.room.width / 2);
    // A recessed light has no body in the room, so it goes as close as it was told to.
    expect(fitAt(doc.room, fixture, -doc.room.width / 2 + 0.03, 0, look("generic-downlight"))[0]).toBeCloseTo(-doc.room.width / 2 + 0.03);
    const wall = { position: [0, 1.6, -doc.room.depth / 2], normal: [0, 0, 1] } as Fixture;
    const beside = fitAt(doc.room, wall, doc.room.width / 2 - 0.03, 0, look("generic-wall-globe"));
    expect(doc.room.width / 2 - beside[0]).toBeGreaterThan(0.05);
    expect(beside[2]).toBeCloseTo(-doc.room.depth / 2);
  });

  it("crosses the edge of a tray in one step, at the height it had", () => {
    const id = "generic-pendant-cylinder";
    const from = hung(tray, id, 0, 0);
    const [fixture] = from.fixtures;
    const side = tray.room.width / 2 - 0.6;
    const { radius } = extentOf(look(id));
    let at = fixture;
    for (let i = 0; i < 200 && at.position[0] < side; i += 1) {
      const to = nudgeFixture(tray.room, at, [0.0254, 0, 0], look(id));
      expect(to[0]).toBeGreaterThan(at.position[0]);
      expect(Math.abs(to[0] - side)).toBeGreaterThan(radius);
      at = { ...at, ...movedTo(from, at, to, look(id)) };
    }
    expect(at.position[1]).toBeCloseTo(tray.room.height);
    expect(edge({ ...from, fixtures: [at] }, id)).toBeCloseTo(edge(from, id));
  });

  it("has its copy beside it, clear of it and of the walls", () => {
    for (const id of ["generic-pendant-ring", "generic-pendant-bar", "generic-pendant-cylinder"]) {
      for (const x of [0, tray.room.width / 2 - 0.9]) {
        const from = hung(tray, id, x, 0);
        const { document } = duplicateSelection(from, { kind: "fixture", id: from.fixtures[0].id }, catalog);
        const [one, other] = document.fixtures;
        const { radius } = extentOf(look(id));
        expect(Math.abs(other.position[0] - one.position[0]), id).toBeGreaterThan(radius * 2);
        expect(Math.abs(other.position[0]) + radius, id).toBeLessThanOrEqual(tray.room.width / 2 + 1e-6);
        expect(edge({ ...from, fixtures: [other] }, id), id).toBeCloseTo(edge(from, id));
      }
    }
  });

  it("lies close beside a wall when it is long, and has no place where it doesn't fit", () => {
    const id = "generic-pendant-bar";
    const { length, thick } = barOf(look(id));
    const from = hung(doc, id, 0, -doc.room.depth / 2 + 0.15);
    const [fixture] = from.fixtures;
    // Along the room, so its side is at the wall, not its end.
    expect(fixture.heading).toBe(90);
    expect(fixture.position[2] + doc.room.depth / 2).toBeLessThan(0.2);
    expect(fixture.position[2] + doc.room.depth / 2).toBeGreaterThan(thick / 2);
    // Turned across, its end is at the wall.
    const across = { ...fixture, heading: 0 };
    expect(fitAt(doc.room, across, fixture.position[0], fixture.position[2], look(id))[2]).toBeCloseTo(length / 2 - doc.room.depth / 2);

    const closet: StudioDocument = { ...doc, room: { ...doc.room, width: 0.8 } };
    const hit = { point: [0, doc.room.height, 0] as [number, number, number], normal: [0, -1, 0] as [number, number, number] };
    const put = (id: string) => placeFixtureAt(closet, family(id), family(id).options[0], defaultChoice(family(id)), hit);
    expect(put("generic-pendant-ring")).toBeNull();
    expect(put("generic-pendant-cylinder")).not.toBeNull();
    expect(put("generic-downlight")).not.toBeNull();
  });

  describe("with several cells in a row", () => {
    const { width, depth, height } = doc.room;
    const put = (from: StudioDocument, { id, options }: { id: string; options: LightOption[] }, x: number, z: number) => {
      const option = options[options.length - 1];
      return placeFixtureAt(from, family(id), option, defaultChoice(family(id), option), { point: [x, ceilingHeightAt(from.room, x, z), z], normal: [0, -1, 0] });
    };

    it("lies along the wall it is beside, as close to it as it is wide", () => {
      for (const row of [TRIM_ROW, BOX_ROW, HEAD_ROW]) {
        const { width: wide, length } = lieOf({ family: row, option: row.options[0] })!;
        for (const [x, z, heading] of [[0.3, 0.01 - depth / 2, 0], [width / 2 - 0.01, 0.2, 90], [0.3, depth / 2 - 0.01, 180]]) {
          const placed = put(doc, row, x, z)!;
          expect(Math.abs(placed.heading!), row.id).toBe(heading);
          const away = heading === 90 ? width / 2 - placed.position[0] : depth / 2 - Math.abs(placed.position[2]);
          expect(away, row.id).toBeGreaterThan(wide / 2 + 0.01);
          expect(away, row.id).toBeLessThan(Math.max(0.08, wide / 2 + 0.012) + 0.026);
        }
        // In a corner its end stays out of the other wall too.
        const corner = put(doc, row, width / 2 - 0.02, 0.01 - depth / 2)!;
        expect(width / 2 - corner.position[0], row.id).toBeGreaterThan(length / 2);
      }
    });

    it("makes room when it is turned with its end to the wall", () => {
      const [fixture] = addFixtures(doc, [put(doc, BOX_ROW, 0.3, 0.01 - depth / 2)!]).document.fixtures;
      const [, , z] = fitAt(doc.room, { ...fixture, heading: 90 }, fixture.position[0], fixture.position[2], { family: BOX_ROW, option: BOX_ROW.options[0] });
      expect(z + depth / 2).toBeCloseTo(0.168 / 2, 6);
    });

    it("stays on one side of a step in the ceiling, and out of a place that is too short", () => {
      const side = tray.room.width / 2 - 0.6;
      for (let x = side - 0.15; x < side + 0.15; x += 0.02) {
        const placed = put(tray, TRIM_ROW, x, -depth / 2 + 1.2)!;
        const reach = placed.heading! % 180 === 0 ? 0.084 : 0.025;
        expect(Math.abs(placed.position[0] - side)).toBeGreaterThan(reach);
        expect(placed.position[1]).toBeCloseTo(ceilingHeightAt(tray.room, placed.position[0], placed.position[2]), 9);
      }
      const closet: StudioDocument = { ...doc, room: { ...doc.room, width: 0.4, depth: 0.38 } };
      expect(put(closet, TRIM_ROW, 0, 0)).not.toBeNull();
      expect(put(closet, BAR_ROW, 0, 0)).toBeNull();
      expect(height).toBeGreaterThan(2);
    });
  });

  it("gives a ring in the ceiling a place for all of it, unlike a small opening", () => {
    const at = (from: StudioDocument, x: number, id = "ceiling-ring") =>
      placeFixtureAt(from, family(id), family(id).options[0], defaultChoice(family(id)), { point: [x, ceilingHeightAt(from.room, x, 0), 0], normal: [0, -1, 0] });
    const side = doc.room.width / 2;
    // A metre across, so its middle stays half a metre from the wall, rounded to the half inch.
    const placed = at(doc, side - 0.1)!;
    expect(side - placed.position[0]).toBeGreaterThanOrEqual(0.5);
    expect(side - placed.position[0]).toBeLessThan(0.52);
    expect(placed.position[1]).toBeCloseTo(doc.room.height);
    expect(at({ ...doc, room: { ...doc.room, width: 0.8 } }, 0)).toBeNull();
    // On one level of a tray, never across its edge.
    for (const x of [0, side - 0.6 - 0.2, side - 0.6 + 0.1]) {
      const { position } = at(tray, x)!;
      expect(Math.abs(Math.abs(position[0]) - (side - 0.6)), `${x}`).toBeGreaterThanOrEqual(0.5);
      for (const edge of [-0.499, 0.499]) expect(ceilingHeightAt(tray.room, position[0] + edge, position[2]), `${x}`).toBeCloseTo(position[1]);
    }
    const [fixture] = addFixtures({ ...doc, fixtures: [] }, [placed]).document.fixtures;
    expect(fitAt(doc.room, fixture, 0.03 - side, 0, look("ceiling-ring"))[0]).toBeCloseTo(0.5 - side, 2);
  });

  it("keeps a glowing ring or tube clear of the wall, one that hangs upright with its flat side to it", () => {
    const back = -doc.room.depth / 2;
    const gap = (id: string) => hung(doc, id, 0, back + 0.05).fixtures[0].position[2] - back;
    expect(gap("pendant-hoop")).toBeGreaterThanOrEqual(0.5);
    expect(gap("pendant-hoop")).toBeLessThan(0.53);
    for (const id of ["pendant-loop", "pendant-tube"]) {
      expect(gap(id), id).toBeGreaterThan(0.015);
      expect(gap(id), id).toBeLessThan(0.1);
    }
    expect(hung(doc, "pendant-loop", 0, back + 0.05).fixtures[0].heading).toBe(90);
    // Its edge is a metre below its top, so it hangs as low as it has to and no lower.
    for (const id of ["pendant-loop", "pendant-tube"]) {
      const from = hung(doc, id, 0, 0);
      const { position, drop } = from.fixtures[0];
      expect(position[1] - drop - 0.5, id).toBeCloseTo(Math.min(2.1, doc.room.height - shortestDrop(look(id)) - 0.5), 1);
    }
  });

  it("keeps its front out of the next wall where two walls meet at a sharp angle", () => {
    const home = startFromPlan(HOUSES.bay, { name: "bay", height: 2.7 });
    const kitchen = shellOf(home.room).spaces.find((space) => space.name === "Kitchen")!;
    // The far end of its south wall, where a wall comes in at 45 degrees.
    const face = kitchen.faces.find((item) => item.normal[1] < -0.9 && Math.abs(item.a[0] - 2.415) < 0.01)!;
    const hit = { point: [face.a[0] - 0.04, 1.5, face.a[1]] as [number, number, number], normal: [0, 0, -1] as [number, number, number] };
    for (const id of ["generic-wall-globe", "generic-wall-up-down", "generic-wall-cylinder", "generic-wall-panel"]) {
      const kind = look(id);
      const at = placeFixtureAt(home, family(id), family(id).options[0], defaultChoice(family(id)), hit)!;
      const from = addFixtures(home, [at]).document;
      const clear = ([x, , z]: [number, number, number]) => depthInside(kitchen.outline, kitchen.holes, [x + reachOf(kind), z - depthOf(kind)]);
      expect(clear(from.fixtures[0].position), `${id} placed`).toBeGreaterThan(0);
      const away = { ...from.fixtures[0], position: [0, 1.5, face.a[1]] as [number, number, number] };
      const dragged = dragFixture(from, away, [3, 1.5, face.a[1]], kind).patch.position!;
      expect(clear(dragged), `${id} dragged`).toBeGreaterThan(0);
      let pushed = away;
      for (let i = 0; i < 300; i += 1) pushed = { ...pushed, position: nudgeFixture(home.room, pushed, [0.0254, 0, 0], kind) };
      expect(pushed.position[0]).toBeGreaterThan(1.5);
      expect(clear(pushed.position), `${id} with the arrow keys`).toBeGreaterThan(-0.006);
    }
  });

  it("makes room when a larger light takes its place", () => {
    const from = hung(doc, "generic-pendant-cylinder", -doc.room.width / 2 + 0.2, 0.4);
    const [fixture] = from.fixtures;
    const swapped = replaceProduct(from, [fixture.id], defaultChoice(family("generic-pendant-ring")), catalog);
    const [x, , z] = swapped.fixtures[0].position;
    expect(x - extentOf(look("generic-pendant-ring")).radius).toBeCloseTo(-doc.room.width / 2);
    expect(z).toBeCloseTo(fixture.position[2]);
    // Back to the small one: nothing asks it to move.
    expect(replaceProduct(swapped, [fixture.id], fixture.product, catalog).fixtures[0].position).toEqual(swapped.fixtures[0].position);
  });

  it("makes room in a corner too, on a wall and for a piece of track", () => {
    const { width, depth, height } = doc.room;
    const put = (id: string, point: [number, number, number], normal: [number, number, number]) => addFixtures(doc, [placeFixtureAt(doc, family(id), family(id).options[0], defaultChoice(family(id)), { point, normal })!]).document;
    const corner = put("generic-wall-cylinder", [width / 2, 1.5, -depth / 2], [0, 0, 1]);
    expect(width / 2 - corner.fixtures[0].position[0]).toBeLessThan(0.1);
    const wider = replaceProduct(corner, [corner.fixtures[0].id], defaultChoice(family("generic-picture")), catalog).fixtures[0];
    expect(width / 2 - wider.position[0]).toBeCloseTo(reachOf(look("generic-picture")));
    // A head in the corner faces the nearest wall, and its track runs along that wall without going into the other.
    for (const point of [[width / 2 - 0.02, height, depth / 2 - 0.05], [0.05 - width / 2, height, 0.02 - depth / 2]] as Array<[number, number, number]>) {
      const [{ position, heading }] = put("generic-track", point, [0, -1, 0]).fixtures;
      const [along, across] = heading % 180 === 0 ? [width / 2 - Math.abs(position[0]), depth / 2 - Math.abs(position[2])] : [depth / 2 - Math.abs(position[2]), width / 2 - Math.abs(position[0])];
      expect(along).toBeGreaterThan(TRACK.length / 2);
      expect(across).toBeLessThan(0.12);
    }
  });
});

describe("moving linear light", () => {
  const { room: flat } = empty();
  const room = { ...flat, ceiling: { type: "tray" as const, border: 0.6, rise: 0.3, trough: 0.15, lip: 0.07 } };
  const center = room.height + 0.3;
  type Run = Parameters<typeof slideRun>[1];
  const shift = (run: Run, delta: [number, number, number]) => {
    const { start, end } = slideRun(room, run, delta);
    const [a, b] = [start.map((value, i) => value - run.start[i]), end.map((value, i) => value - run.end[i])];
    // Both ends go the same way, so it keeps its length and its direction.
    a.forEach((value, i) => expect(value).toBeCloseTo(b[i], 9));
    return a;
  };
  const close = (values: number[], wanted: number[]) => values.forEach((value, i) => expect(value).toBeCloseTo(wanted[i], 9));

  it("slides along its surface", () => {
    const onTop: Run = { start: [-0.5, center - 0.012, 0], end: [0.5, center - 0.012, 0], normal: [0, -1, 0] };
    close(shift(onTop, [0.0254, 0, 0.1]), [0.0254, 0, 0.1]);
    const onNorth: Run = { start: [-0.5, 1.5, 0.012 - room.depth / 2], end: [0.5, 1.5, 0.012 - room.depth / 2], normal: [0, 0, 1] };
    close(shift(onNorth, [0.0254, 0.1, 0.3]), [0.0254, 0.1, 0]);
  });

  it("stops when one of its ends meets a wall, the floor or the top of the wall", () => {
    const run: Run = { start: [0.2, 1.5, 0.012 - room.depth / 2], end: [1.2, 1.5, 0.012 - room.depth / 2], normal: [0, 0, 1] };
    const [right, up] = shift(run, [99, 99, 0]);
    expect(1.2 + right).toBeLessThan(room.width / 2);
    expect(1.2 + right).toBeGreaterThan(room.width / 2 - 0.05);
    expect(1.5 + up).toBeLessThan(room.height);
    const [left, down] = shift(run, [-99, -99, 0]);
    expect(0.2 + left).toBeGreaterThan(-room.width / 2);
    expect(1.5 + down).toBeGreaterThan(0);
    // One from wall to wall can only go the other way.
    const across: Run = { start: [-room.width / 2, center - 0.012, 0], end: [room.width / 2, center - 0.012, 0], normal: [0, -1, 0] };
    close(shift(across, [1, 0, 0.1]), [0, 0, 0.1]);
  });

  it("follows the ceiling it is on, and keeps its height under a shelf", () => {
    const near = -room.depth / 2 + 0.65;
    const up: Run = { start: [-0.5, center - 0.012, near], end: [0.5, center - 0.012, near], normal: [0, -1, 0] };
    // From the raised middle to the lower border, and back.
    close(shift(up, [0, 0, -0.1]), [0, -0.3, -0.1]);
    close(shift({ ...up, ...slideRun(room, up, [0, 0, -0.1]) }, [0, 0, 0.1]), [0, 0.3, 0.1]);
    const shelf: Run = { ...up, start: [-0.5, 1.8, near], end: [0.5, 1.8, near] };
    close(shift(shelf, [0, 0, -0.1]), [0, 0, -0.1]);
  });
});

describe("holding pieces inside", () => {
  const size = { width: 1, height: 1, depth: 0.5 };
  const base: Element = { id: "e", kind: "art", name: "Art", wall: "north", along: 0.5, x: 0, z: 0, rotation: 0, elevation: 1.2, params: {}, finishes: {} };

  it("moves a piece only as far as it has to, and one that is too big to the middle", () => {
    const { room } = empty();
    expect(holdPiece(room, base, size)).toEqual(base);
    expect(holdPiece(room, { ...base, along: -99, elevation: 99 }, size)).toEqual({ ...base, along: 0.5 - room.width / 2, elevation: room.height - 1 });
    const long = { ...size, width: room.width + 1 };
    expect(pieceRange(room, base, long).along).toBe(0);
    expect(holdPiece(room, base, long).along).toBeCloseTo(0);
    const sofa: Element = { ...base, kind: "model", modelId: "x", wall: null, rotation: 90, elevation: 0, x: 99, z: -99 };
    expect(holdPiece(room, sofa, size)).toMatchObject({ x: room.width / 2 - 0.25, z: 0.5 - room.depth / 2 });
  });

  it("goes the way the arrow points on every wall, by exactly one step", () => {
    const { room } = empty();
    for (const wall of ["north", "east", "south", "west"] as const) {
      const start = { ...base, wall };
      const { origin: from } = elementFrame(room, start);
      const delta: [number, number, number] = wall === "north" || wall === "south" ? [0.0254, 0, 0] : [0, 0, 0.0254];
      const { origin: to } = elementFrame(room, { ...start, ...nudgeElement(room, start, delta, size) });
      to.forEach((value, axis) => expect(value - from[axis]).toBeCloseTo(delta[axis], 9));
    }
  });

  it("leaves a door in the corner it was drawn in, where its casing ends at the next wall", () => {
    const { room, elements } = startFromPlan(HOUSES.manor, { name: "Manor", height: 2.9 });
    const door = elements.find(({ name }) => name === "Door, Bedroom 1 to Great room")!;
    const doorSize = elementSize(door, room);
    const [dx, , dz] = elementFrame(room, door).x;
    const step = (right: number) => nudgeElement(room, door, [dx * right, 0, dz * right], doorSize).along! - door.along;
    expect(step(-0.0254)).toBeCloseTo(-0.0254, 9);
    expect(step(0.0254)).toBeCloseTo(0, 9);
    // Picked up and put back.
    expect(dragElement(room, door, [dx * 0.01, 0, dz * 0.01], doorSize).along).toBeCloseTo(door.along, 9);
    // From anywhere else it stops where all of the casing is still on the wall.
    const { along } = dragElement(room, { ...door, along: 0 }, [dx * 9, 0, dz * 9], doorSize);
    expect(door.along - along!).toBeCloseTo(0.055, 3);
  });

  it("raises a picture that was let down to the floor, but no sideboard", () => {
    const { room } = empty();
    const up: [number, number, number] = [0, 0.0254, 0];
    const picture: Element = { ...base, kind: "model", modelId: "art-abstract-framed", elevation: 0 };
    expect(nudgeElement(room, picture, up, size).elevation).toBeCloseTo(0.0254);
    expect(nudgeElement(room, { ...picture, modelId: "sideboard-slatted-walnut" }, up, size).elevation).toBeUndefined();
  });
});

it("measures to the closest walls", () => {
  const { room } = empty();
  const [a, b] = wallDistances(room, [room.width / 2 - 0.6, 2.5, -room.depth / 2 + 0.9]);
  expect(a.wall).toBe("east");
  expect(a.distance).toBeCloseTo(0.6, 9);
  expect(b.wall).toBe("north");
  expect(b.distance).toBeCloseTo(0.9, 9);
});

describe("new pieces", () => {
  const room = empty();
  // What the Furnish panel hands over: a kind and nothing else.
  it.each(ELEMENTS.map((definition) => [definition.label, definition] as const))("places a %s with its default sizes", (_label, definition) => {
    const wall = definition.mount === "wall" ? ("north" as const) : null;
    const ceiling = definition.mount === "ceiling" ? { ceiling: true } : {};
    const blank = { kind: definition.kind, name: definition.label, along: 0, x: 0, z: 0, rotation: 0, elevation: definition.defaultElevation ?? 0, params: {}, finishes: {}, wall, ...ceiling };
    const size = elementSize({ ...blank, id: "new" }, room.room);
    for (const value of Object.values(size)) expect(value).toBeGreaterThan(0);
    expect(Object.keys(size).sort()).toEqual(["depth", "height", "width"]);
    const move = dragElement(room.room, { ...blank, id: "new" }, [0.4, 0, 0.3], size);
    const { meshes } = buildScene(addElement(room, { ...blank, ...move }).document);
    const own = meshes.filter((mesh) => mesh.owner.kind === "element");
    expect(own.length).toBeGreaterThan(0);
    for (const { id, positions } of own) expect(positions.every(Number.isFinite), id).toBe(true);
  });
});

describe("things on the ceiling", () => {
  const speaker = (place: Partial<Element> = {}): Element => ({ id: "s", kind: "speaker-ceiling", name: "Speaker", wall: null, ceiling: true, along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params: {}, finishes: {}, ...place });
  const size = elementSize(speaker(), empty().room);
  const under = (ceiling: CeilingSpec) => ({ ...empty().room, ceiling });
  const tray = under({ type: "tray", border: 0.8, rise: 0.25, trough: 0.15, lip: 0.06 });

  it("hang from it at every height it has", () => {
    for (const [x, z] of [[0, 0], [tray.width / 2 - 0.3, 0.5]]) expect(elementFrame(tray, speaker({ x, z, elevation: 1.2 })).origin).toEqual([x, ceilingHeightAt(tray, x, z), z]);
  });

  it("line up with lights, each other and the middle of the room, and lights with them", () => {
    const document: StudioDocument = { ...empty(), elements: [speaker({ id: "other", x: 1.2, z: -1.1 })] };
    const near = dragOnCeiling(document, speaker(), [1.23, 0, 0.9], size);
    expect(near.move.x).toBe(1.2);
    expect(near.guides).toHaveLength(1);
    expect(snapCeiling(document, 1.17, 0.6).x).toBe(1.2);
    // It isn't in its own way.
    expect(snapCeiling(document, 1.17, 0.6, "other").x).not.toBe(1.2);
  });

  it("stay in the room and off the step of a tray or a floating ceiling", () => {
    const [w, d] = [tray.width / 2, tray.depth / 2];
    const half = size.width / 2;
    expect(holdPiece(tray, speaker({ x: 9, z: -9 }))).toMatchObject({ x: w - half, z: half - d });
    const step = w - 0.8;
    expect(holdPiece(tray, speaker({ x: step - 0.02 })).x).toBeCloseTo(step - half, 9);
    expect(holdPiece(tray, speaker({ x: 0.02 - step })).x).toBeCloseTo(half - step, 9);
    expect(holdPiece(tray, speaker({ x: step + 0.02, z: 0.3 }))).toMatchObject({ x: step + half, z: 0.3 });
    // There is no room beside a floating ceiling.
    const floating = under({ type: "floating", gap: 0.16, drop: 0.2 });
    expect(holdPiece(floating, speaker({ x: w - 0.1 })).x).toBeCloseTo(w - 0.16 - half, 9);
    // Longer than the middle part: as close to it as that goes.
    const long = speaker({ kind: "air-diffuser", params: { length: 6 } });
    expect(holdPiece(tray, { ...long, x: 0.4 }).x).toBeCloseTo(0, 9);
    for (let i = 0; i < 400; i += 1) {
      const held = holdPiece(tray, speaker({ x: (((i * 0.7549) % 1) - 0.5) * tray.width, z: (((i * 0.5698) % 1) - 0.5) * tray.depth }));
      const heights = [-1, 1].flatMap((a) => [-1, 1].map((b) => ceilingHeightAt(tray, held.x + a * (half - 0.001), held.z + b * (half - 0.001))));
      expect(new Set(heights).size, `${held.x}, ${held.z}`).toBe(1);
    }
  });

  it("keep lights at their edge, which is round or has corners", () => {
    const { room } = empty();
    const [half, gap] = [size.width / 2, 0.1];
    const round = speaker({ x: 1, z: -1 });
    const square = { ...round, params: { shape: 1 } };
    expect(gapToDevice(room, round, [1 + half + gap, -1])).toBeCloseTo(gap, 9);
    expect(gapToDevice(room, round, [1 + half, -1 - half])).toBeCloseTo(half * (Math.SQRT2 - 1), 9);
    expect(gapToDevice(room, square, [1 + half, -1 - half])).toBeCloseTo(0, 9);
    expect(gapToDevice(room, square, [1 + half + gap, -1 - half - gap])).toBeCloseTo(gap * Math.SQRT2, 9);
    expect(gapToDevice(room, square, [1, -1])).toBeCloseTo(-half, 9);
    // A long one turns with its frame.
    const slot = speaker({ kind: "air-diffuser", params: { length: 1.2 }, rotation: 90 });
    expect(gapToDevice(room, slot, [0, 0.7])).toBeCloseTo(0.1, 2);
    expect(gapToDevice(room, slot, [0.7, 0])).toBeGreaterThan(0.6);
  });

  it("move by exactly one step with the arrow keys", () => {
    const { room } = empty();
    expect(nudgeElement(room, speaker({ x: 0.5, z: 0.5 }), [0.0254, 0, -0.0254], size)).toEqual({ x: 0.5254, z: 0.4746 });
  });
});

describe("switches and outlets", () => {
  it("keep the height of their middle in whole inches", () => {
    const { room } = empty();
    const outlet: Element = { id: "o", kind: "outlet", name: "Outlet", wall: "north", along: 0, x: 0, z: 0, rotation: 0, elevation: inches(16) - inches(2.25), params: {}, finishes: {} };
    const size = elementSize(outlet, room);
    const { elevation } = dragElement(room, outlet, [0, 0.671, 0], size);
    expect((elevation! + size.height / 2) / inches(1)).toBeCloseTo(42, 9);
  });

  it("are put into a starter room by the height of their middle and what they are on", () => {
    const { room, elements } = new Draft("Test", empty().room, catalog)
      .device("keypad", "Keypad", "north", 0.5)
      .device("outlet", "Outlet", "north", -0.5, { middle: inches(44), offset: 0.01, params: { gangs: 2 } })
      .device("touch-screen", "Touch screen", "south", 0, { params: { diagonal: 10, upright: 1 } })
      .onCeiling("smoke-detector", "Smoke detector", 0.4, 0.2)
      .scene("On", {})
      .build();
    const middles = elements.filter(({ wall }) => wall).map((element) => (element.elevation + elementSize(element, room).height / 2) / inches(1));
    [48, 44, 54].forEach((height, i) => expect(middles[i]).toBeCloseTo(height, 9));
    expect(elements.map(({ params }) => params.offset)).toEqual([0, 0.01, 0, undefined]);
    expect(elements[1].params.gangs).toBe(2);
    expect(elements[3]).toMatchObject({ wall: null, ceiling: true, elevation: 0 });
  });
});
