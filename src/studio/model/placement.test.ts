import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog, type LightOption } from "../catalog/types";
import { buildScene } from "../scene/build";
import { ELEMENTS } from "../scene/elements";
import { ceilingHeightAt, elementFrame } from "../scene/frames";
import { Draft } from "./draft";
import { addElement, defaultChoice } from "./operations";
import { dragElement, dragFixture, dragOnCeiling, elementSize, holdPiece, mountAccepts, nudgeElement, nudgeFixture, pieceRange, placeFixtureAt, planeHit, slideRun, slideTo, snapCeiling, wallDistances } from "./placement";
import { TEMPLATES } from "./templates";
import type { CeilingSpec, Element, StudioDocument } from "./types";
import { inches } from "./units";

const catalog = createCatalog(GENERIC_FAMILIES);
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
