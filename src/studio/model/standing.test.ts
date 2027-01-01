import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { fixtureAxes } from "../light/assemble";
import { buildScene } from "../scene/build";
import { addFixtures, addRun, defaultChoice, moveElement, removeSelection, standOnRugs, updateElement } from "./operations";
import { holderFinder, loadOf } from "./standing";
import { StudioStore } from "./store";
import { TEMPLATES } from "./templates";
import type { Element, FixtureMount, StudioDocument, Vec3 } from "./types";

const catalog = studioCatalog();
const product = defaultChoice(catalog.get("generic-downlight")!);
const template = (id: string) => TEMPLATES.find((item) => item.id === id)!.build(catalog);

/** An empty room with only these pieces in it. */
function roomWith(...pieces: Array<Partial<Element> & { id: string }>): StudioDocument {
  const blank = { kind: "model", wall: null, along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params: {}, finishes: {} };
  return { ...template("empty"), elements: pieces.map((piece) => ({ ...blank, name: piece.id, ...piece })) };
}

/** Adds a light and says what holds it. */
function heldBy(document: StudioDocument, mount: FixtureMount, position: Vec3, normal: Vec3) {
  const { document: next } = addFixtures(document, [{ product, mount, position, normal }]);
  return holderFinder(next)(next.fixtures[next.fixtures.length - 1])?.id ?? null;
}

const UP: Vec3 = [0, 1, 0];
const DOWN: Vec3 = [0, -1, 0];

describe("what a light or an object is on", () => {
  it("finds millwork by its real faces", () => {
    const bedroom = template("bedroom");
    for (const lamp of bedroom.fixtures.filter((item) => item.mount === "floor")) expect(holderFinder(bedroom)(lamp)?.id).toBe("headboard");
    const kitchen = template("kitchen");
    const { depth } = kitchen.room;
    // Under the wall cabinets, on the counter, on the splash between them, and in the air in front of them.
    expect(heldBy(kitchen, "ceiling", [0.889, 1.438, -depth / 2 + 0.2], DOWN)).toBe("kitchen");
    expect(heldBy(kitchen, "floor", [0.889, 0.92, -depth / 2 + 0.3], UP)).toBe("kitchen");
    expect(heldBy(kitchen, "ceiling", [0.889, 1.438, -depth / 2 + 0.5], DOWN)).toBeNull();
    expect(heldBy(kitchen, "floor", [0.889, 1.2, -depth / 2 + 0.3], UP)).toBeNull();
  });

  it("finds what stands in a niche, on a shelf of a furniture model and on a sofa", () => {
    const room = roomWith(
      { id: "niche", kind: "niche", wall: "north", elevation: 1 },
      { id: "vase", modelId: "vase-bottle-white", z: -template("empty").room.depth / 2 - 0.15, elevation: 1 },
      { id: "shelving", modelId: "shelving-steel-walnut", x: 1.5 },
      { id: "books", modelId: "books-row", x: 1.8, z: 0.05, elevation: 1.31 },
      { id: "sofa", modelId: "sofa-boucle-modular", z: 2, rotation: 180 },
      { id: "pillows", modelId: "throw-pillows", x: 0.8, z: 2.1, elevation: 0.41 },
    );
    const holder = (id: string) => holderFinder(room)(room.elements.find((item) => item.id === id)!)?.id ?? null;
    expect(["vase", "books", "pillows"].map(holder)).toEqual(["niche", "shelving", "sofa"]);
    expect(["niche", "shelving", "sofa"].map(holder)).toEqual([null, null, null]);
  });

  it("leaves out what is on the floor, a wall or the ceiling", () => {
    const { room } = template("empty");
    const document = roomWith({ id: "rug", kind: "rug" }, { id: "tree", modelId: "plant-pachira-tree", z: -room.depth / 2 + 0.3 }, { id: "closet", kind: "bookcase", wall: "west", params: { height: 3.6 } });
    expect(heldBy(document, "floor", [0.2, 0.012, 0.3], UP)).toBeNull();
    // On the wall behind the tree, and on the ceiling right over it.
    expect(heldBy(document, "wall", [0, 1.5, -room.depth / 2], [0, 0, 1])).toBeNull();
    expect(heldBy(document, "ceiling", [0, room.height, -room.depth / 2 + 0.3], DOWN)).toBeNull();
    const run = addRun(document, { product, start: [-1, room.height - 0.012, 0], end: [1, room.height - 0.012, 0], normal: DOWN });
    expect(holderFinder(run.document)(run.document.runs[0])).toBeNull();
  });

  it("leaves speakers on the ceiling, whatever is under them", () => {
    const { room } = template("empty");
    const document = roomWith({ id: "closet", kind: "bookcase", wall: "north", params: { height: 3.6 } }, { id: "table", modelId: "side-table-marble-round" }, { id: "speaker", kind: "speaker-ceiling", ceiling: true, elevation: 0.5 });
    const speaker = document.elements[2];
    expect(holderFinder(document)(speaker)).toBeNull();
    expect(heldBy(document, "pendant", [0, room.height, 0], DOWN)).toBeNull();
    expect(moveElement(document, "table", { x: 0.7 }).elements[2]).toBe(speaker);
    // And nothing on the table goes along with a speaker.
    const vase = { ...document, elements: [...document.elements, { ...speaker, id: "vase", kind: "model", ceiling: undefined, modelId: "vase-bottle-white", elevation: 0.54 }] };
    expect(moveElement(vase, "speaker", { x: 0.7 }).elements[3]).toMatchObject({ x: 0, elevation: 0.54 });
  });

  it("prefers the piece it touches over one it is only inside of", () => {
    const document = roomWith({ id: "sofa", modelId: "sofa-boucle-modular" }, { id: "table", modelId: "side-table-marble-round", x: 1.1, z: 0.3 });
    expect(heldBy(document, "floor", [1.15, 0.539, 0.35], UP)).toBe("table");
    expect(heldBy(document, "floor", [0.5, 0.42, 0.1], UP)).toBe("sofa");
  });
});

describe("moving a piece", () => {
  const find = <T extends { id: string }>(items: T[], id: string) => items.find((item) => item.id === id)!;

  it("moves a lamp that stands on books that stand on a table", () => {
    const start = roomWith({ id: "table", modelId: "dining-table-stone-oak" }, { id: "books", modelId: "books-stack", x: 0.4, z: 0.1, elevation: 0.745 }, { id: "chair", modelId: "dining-chair-barrel", z: 1 });
    const { document, ids } = addFixtures(start, [{ product, mount: "floor", position: [0.42, 0.841, 0.12], normal: UP }]);
    const next = moveElement(document, "table", { x: 1, z: -0.5 });
    expect(find(next.elements, "books")).toMatchObject({ x: 1.4, z: -0.4, elevation: 0.745 });
    expect(find(next.fixtures, ids[0]).position).toEqual([1.42, 0.841, -0.38]);
    expect(find(next.elements, "chair")).toBe(find(document.elements, "chair"));
    // Moving the books takes the lamp, but not the table.
    const books = moveElement(document, "books", { x: -0.4 });
    expect(find(books.fixtures, ids[0]).position[0]).toBeCloseTo(-0.38, 9);
    expect(find(books.elements, "table")).toBe(find(document.elements, "table"));
  });

  it("carries lights along to another wall, still aimed at the same part of the piece", () => {
    const { room } = template("empty");
    const face = -room.depth / 2 + 0.05;
    const start = roomWith({ id: "panel", kind: "feature-panel", wall: "north", along: 0.5, params: { thickness: 0.05 } });
    const { document, ids } = addFixtures(start, [{ product, mount: "wall", position: [0.2, 1.6, face], normal: [0, 0, 1], heading: 30, tilt: 20 }]);
    const moved = find(moveElement(document, "panel", { wall: "east", along: -0.4 }).fixtures, ids[0]);
    // It was 0.3 left of the panel's middle. On the east wall, left as seen from the room is north.
    [room.width / 2 - 0.05, 1.6, -0.7].forEach((value, axis) => expect(moved.position[axis]).toBeCloseTo(value));
    expect(moved.normal).toEqual([-1, 0, 0]);
    expect(moved).toMatchObject({ heading: 30, tilt: 20 });
  });

  it("takes along the light in its edges, which is in the room where it was last", () => {
    const shelves = roomWith({ id: "shelves", kind: "floating-shelves", wall: "north", elevation: 1, params: { count: 1 } });
    const [{ id }] = buildScene(shelves).slots;
    const edge = (document: StudioDocument) => buildScene(document).slots.find((slot) => slot.id === id)!;
    const lit = addRun(shelves, { product: defaultChoice(catalog.get("generic-linear")!), slot: edge(shelves), zoneId: shelves.zones[0].id }).document;
    for (const moved of [moveElement(lit, "shelves", { wall: "south", along: 0.4 }), moveElement(lit, "shelves", { wall: "east" }, loadOf(lit, lit.elements[0]))]) {
      const [[run], now] = [moved.runs, edge(moved)];
      for (const axis of [0, 1, 2]) expect([run.start[axis], run.end[axis], run.normal[axis]].map((value) => value.toFixed(6))).toEqual([now.start[axis], now.end[axis], now.normal[axis]].map((value) => value.toFixed(6)));
    }
  });

  it("raises what stands on a shelf with the shelf", () => {
    const document = roomWith(
      { id: "shelves", kind: "floating-shelves", wall: "north", elevation: 1, params: { count: 1, thickness: 0.05 } },
      { id: "vase", modelId: "vase-bottle-white", z: -template("empty").room.depth / 2 + 0.14, elevation: 1.05 },
    );
    expect(find(moveElement(document, "shelves", { elevation: 1.25 }).elements, "vase").elevation).toBeCloseTo(1.3, 9);
  });

  it("turns a light's aim with the piece it is under", () => {
    const start = roomWith({ id: "table", kind: "table", x: 1, z: 0.5, rotation: 20, params: { height: 0.75 } });
    // The top of this table is 42 mm thick.
    const { document } = addFixtures(start, [{ product, mount: "ceiling", position: [1.3, 0.708, 0.6], normal: DOWN, heading: 250, tilt: 25 }]);
    const [light] = document.fixtures;
    const [moved] = moveElement(document, "table", { rotation: 110 }).fixtures;
    // A quarter turn from south to east: z becomes x, and x becomes -z.
    const turned = ([x, y, z]: Vec3) => [z, y, -x];
    turned([0.3, 0.708, 0.1]).forEach((value, axis) => expect(moved.position[axis] - [1, 0, 0.5][axis]).toBeCloseTo(value));
    turned(fixtureAxes(light).axis).forEach((value, axis) => expect(fixtureAxes(moved).axis[axis]).toBeCloseTo(value));
  });
});

describe("a piece in another size", () => {
  const find = <T extends { id: string }>(items: T[], id: string) => items.find((item) => item.id === id)!;
  const back = -template("empty").room.depth / 2;

  it("has on its top what stood on its top, each with what stands on that", () => {
    const start = roomWith({ id: "table", modelId: "dining-table-stone-oak", x: 1 }, { id: "books", modelId: "books-stack", x: 1.4, z: 0.1, elevation: 0.745 }, { id: "chair", modelId: "dining-chair-barrel", x: 1, z: 1 });
    const { document, ids } = addFixtures(start, [{ product, mount: "floor", position: [1.42, 0.841, 0.12], normal: UP }]);
    for (const scale of [0.6, 1.4]) {
      const next = moveElement(document, "table", { params: { scale } });
      const books = find(next.elements, "books");
      expect(books.elevation).toBeCloseTo(0.745 * scale, 6);
      expect([books.x, books.z]).toEqual([expect.closeTo(1 + 0.4 * scale, 6), expect.closeTo(0.1 * scale, 6)]);
      const [x, y, z] = find(next.fixtures, ids[0]).position;
      expect([x - books.x, y - books.elevation, z - books.z]).toEqual([expect.closeTo(0.02, 6), expect.closeTo(0.096, 6), expect.closeTo(0.02, 6)]);
      expect(find(next.elements, "chair")).toBe(find(document.elements, "chair"));
    }
  });

  it("keeps things on the face of millwork they were on", () => {
    const table = roomWith({ id: "table", kind: "table", params: { height: 0.75 } }, { id: "vase", modelId: "vase-bottle-white", x: 0.2, elevation: 0.75 });
    expect(find(moveElement(table, "table", { params: { height: 0.9 } }).elements, "vase").elevation).toBeCloseTo(0.9, 4);
    // Glasses make the table higher, but not its top. In the middle there is a runner now.
    const set = find(moveElement(table, "table", { params: { height: 0.75, set: 1 } }).elements, "vase").elevation;
    expect(set).toBeGreaterThanOrEqual(0.75);
    expect(set).toBeLessThan(0.76);

    const shelves = roomWith({ id: "shelves", kind: "floating-shelves", wall: "north", elevation: 1, params: { count: 3, thickness: 0.05 } }, { id: "vase", modelId: "vase-bottle-white", z: back + 0.14, elevation: 1.05 });
    const { document } = addFixtures(shelves, [{ product, mount: "ceiling", position: [0.1, 1, back + 0.14], normal: DOWN }]);
    const thick = moveElement(document, "shelves", { params: { count: 3, thickness: 0.08 } });
    expect(find(thick.elements, "vase").elevation).toBeCloseTo(1.08, 4);
    expect(thick.fixtures[0].position[1]).toBeCloseTo(1, 4);

    const kitchen = roomWith({ id: "kitchen", kind: "kitchen", wall: "north", params: { width: 3 } }, { id: "bowl", modelId: "fruit-bowl-pomegranates", x: 1.4, z: back + 0.3, elevation: 0.92 });
    expect(holderFinder(kitchen)(kitchen.elements[1])?.id).toBe("kitchen");
    const narrow = moveElement(kitchen, "kitchen", { params: { width: 2 } });
    expect(holderFinder(narrow)(narrow.elements[1])?.id).toBe("kitchen");
    expect(find(narrow.elements, "bowl")).toMatchObject({ x: expect.closeTo(1.4 * (2 / 3), 4), elevation: expect.closeTo(0.92, 4) });
  });

  it("changes nothing on it with its color, or when it is only dragged", () => {
    const table = roomWith({ id: "table", kind: "table", params: { height: 0.75 } }, { id: "vase", modelId: "vase-bottle-white", x: 0.2, elevation: 0.7512 });
    expect(find(moveElement(table, "table", { finishes: { top: "walnut" } }).elements, "vase")).toBe(table.elements[1]);
    expect(find(moveElement(table, "table", { x: 1 }, loadOf(table, table.elements[0])).elements, "vase")).toMatchObject({ x: 1.2, elevation: 0.7512 });
  });
});

describe("taking a piece out", () => {
  it("takes along what stands or hangs on it, and nothing else", () => {
    const start = roomWith(
      { id: "table", kind: "table", params: { height: 0.75 } },
      { id: "books", modelId: "books-stack", x: 0.2, elevation: 0.75 },
      { id: "shelves", kind: "floating-shelves", wall: "north", elevation: 1, params: { count: 1, thickness: 0.05 } },
      { id: "chair", modelId: "dining-chair-barrel", z: 1 },
    );
    const { depth } = start.room;
    const { document, ids } = addFixtures(start, [
      { product, mount: "floor", position: [0.22, 0.846, 0.02], normal: UP },
      { product, mount: "ceiling", position: [0, 1, 0.14 - depth / 2], normal: DOWN },
      { product, mount: "ceiling", position: [0, start.room.height, 0], normal: DOWN },
      { product, mount: "wall", position: [0, 1.6, -depth / 2], normal: [0, 0, 1] },
    ]);
    const names = ({ elements, fixtures }: StudioDocument) => [...elements, ...fixtures].map(({ id }) => id);
    expect(names(removeSelection(document, { kind: "element", id: "table" }))).toEqual(["shelves", "chair", ...ids.slice(1)]);
    expect(names(removeSelection(document, { kind: "element", id: "shelves" }))).toEqual(["table", "books", "chair", ids[0], ids[2], ids[3]]);
    expect(names(removeSelection(document, { kind: "element", id: "books" }))).toEqual(["table", "shelves", "chair", ...ids.slice(1)]);
  });
});

describe("standing on rugs", () => {
  const rug = { id: "rug", kind: "rug", params: { width: 3, depth: 2 } };
  const table = { id: "table", modelId: "coffee-table-marble-round" };
  const bowl = { id: "bowl", modelId: "bowl-burl-walnut", x: 0.2, elevation: 0.49 };
  const heights = ({ elements }: StudioDocument) => Object.fromEntries(elements.map((item) => [item.id, Number(item.elevation.toFixed(3))]));

  it("puts a table and what is on it on top of the rug, and back on the floor beside it", () => {
    const store = new StudioStore(roomWith(rug, table, bowl));
    expect(heights(store.document)).toEqual({ rug: 0, table: 0.013, bowl: 0.503 });
    store.change((document) => moveElement(document, "table", { x: 3.2 }));
    expect(heights(store.document)).toEqual({ rug: 0, table: 0, bowl: 0.49 });
    store.undo();
    expect(heights(store.document)).toEqual({ rug: 0, table: 0.013, bowl: 0.503 });
    store.change((document) => removeSelection(document, { kind: "element", id: "rug" }));
    expect(heights(store.document)).toEqual({ table: 0, bowl: 0.49 });
  });

  it("follows a rug that becomes smaller or moves away", () => {
    const store = new StudioStore(roomWith(rug, table));
    store.change((document) => updateElement(document, "rug", { params: { width: 1, depth: 1 } }));
    expect(heights(store.document).table).toBe(0);
    store.change((document) => updateElement(document, "rug", { params: { width: 2, depth: 2 } }));
    expect(heights(store.document).table).toBe(0.013);
    store.change((document) => moveElement(document, "rug", { x: 2 }));
    expect(heights(store.document).table).toBe(0);
  });

  it("goes by the feet: with some beside the rug a sofa stays on the floor", () => {
    const at = (z: number) => heights(standOnRugs(roomWith(rug, { id: "sofa", modelId: "sofa-oak-leather", z }))).sofa;
    expect([at(0), at(0.5), at(0.9)]).toEqual([0.013, 0.013, 0]);
    // The corners of a round table reach past the rug, its feet don't.
    const round = (width: number) => heights(standOnRugs(roomWith({ ...rug, params: { width, depth: 1.2 } }, table))).table;
    expect([round(1.2), round(1)]).toEqual([0.013, 0]);
  });

  it("lays a small rug on a large one, and stands lamps on either", () => {
    const layered = roomWith({ ...rug, id: "small", params: { width: 1, depth: 1 } }, rug, table);
    const { document } = addFixtures(layered, [{ product, mount: "floor", position: [0.1, 0, 0], normal: UP }, { product, mount: "floor", position: [1.2, 0, 0.6], normal: UP }]);
    const settled = standOnRugs(document);
    expect(heights(settled)).toMatchObject({ rug: 0, small: 0.013, table: 0.013 });
    expect(settled.fixtures.map(({ position }) => Number(position[1].toFixed(3)))).toEqual([0.026, 0.013]);
    // Nothing left to do the second time.
    expect(standOnRugs(settled)).toBe(settled);
  });
});
