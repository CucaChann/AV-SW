import { describe, expect, it } from "vitest";
import { studioCatalog } from "../../catalog";
import { isOpening, openingsOf, startFromPlan } from "../../model/fromPlan";
import { addFixtures } from "../../model/operations";
import { elementSize } from "../../model/placement";
import { updatePlan } from "../../model/roomChange";
import { parseStudioDocument } from "../../model/schema";
import { TEMPLATES } from "../../model/templates";
import type { Element, StudioDocument, Vec3 } from "../../model/types";
import { moveWall } from "../../plan/edit";
import { HOUSES } from "../../plan/testing/houses";
import { planOf } from "../../plan/testing/planOf";
import type { PlanOpening } from "../../plan/types";
import { ceilingHeightAt, elementFrame } from "../../scene/frames";
import { shellOf } from "../../scene/shell";
import { furnish } from "../furnish";
import { complaints } from "./testing/inspect";
import { oddHome } from "./testing/oddHomes";

/** One room, w by d metres, with openings on its north (0), east (1), south (2) and west (3) wall. */
function room(name: string, w: number, d: number, openings: Array<Partial<PlanOpening> & Pick<PlanOpening, "kind" | "at" | "width"> & { wall: number }> = []): StudioDocument {
  const plan = planOf([[0, 0, w, 0], [w, 0, w, d], [w, d, 0, d], [0, d, 0, 0]]);
  return startFromPlan({ plan: { ...plan, rooms: [{ id: "r", name, x: w / 2, z: d / 2 }] }, openings: openings.map(({ wall, ...more }, i) => ({ id: `o${i}`, wallId: `w${wall}`, sill: 0, head: 2.1, ...more })) }, { name: "Home", height: 2.7 });
}
const HOMES = Object.keys(HOUSES) as Array<keyof typeof HOUSES>;
const named = (document: StudioDocument, what: RegExp) => document.elements.filter(({ name }) => what.test(name));
const apart = (a: Element, b: Element) => Math.hypot(a.x - b.x, a.z - b.z);

describe("furnishing rooms that nobody expects", () => {
  // In 302 a bath mat lay where the door opens, and in 330 cabinets reached into the casing of a door just around the end of their wall.
  it.each([...Array.from({ length: 24 }, (_, i) => i), 302, 330])("finds nothing to complain about in odd home %i", (seed) => {
    const before = oddHome(seed);
    expect(complaints(before, furnish(before, { coves: seed % 2 === 0 }).document)).toEqual([]);
  });

  it.each(HOMES)("nor in the %s, looked at a second time", (id) => {
    const before = startFromPlan(HOUSES[id], { name: id, height: 2.9 });
    expect(complaints(before, furnish(before).document)).toEqual([]);
  });

  it("would say so if there was something", () => {
    const before = startFromPlan(HOUSES.flat, { name: "flat", height: 2.9 });
    const { document } = furnish(before);
    const after = (what: RegExp, change: (element: Element) => Partial<Element>) => complaints(before, { ...document, elements: document.elements.map((element) => (what.test(element.name) ? { ...element, ...change(element) } : element)) }).join("\n");
    expect(after(/^Coffee table/, ({ elevation }) => ({ elevation: elevation + 0.03 }))).toMatch(/Coffee table.* has a foot 29 mm in the air/);
    expect(after(/^Coffee table/, ({ elevation }) => ({ elevation: elevation - 0.01 }))).toMatch(/Coffee table.* into Rug|Rug.* into Coffee table/);
    expect(after(/^Console/, () => ({ x: -0.7, z: 3.4 }))).toMatch(/Console.* (stands in the way of|is where) Door, Hall/);
    expect(after(/^Kitchen cabinets/, ({ along }) => ({ along: along + 0.2 }))).toMatch(/Kitchen cabinets.* outside Kitchen/);
    expect(after(/^Rug/, ({ rotation }) => ({ rotation: rotation + 8 }))).toMatch(/Sofa.* has a foot/);
    expect(after(/^Bed\b.*Bedroom 1/, () => ({ wall: named(document, /^Door, Bedroom 1/)[0].wall }))).toMatch(/no way between|stands in the way/);
  });

  it("hangs no picture where an open door covers it", () => {
    for (const id of HOMES) {
      const { document } = furnish(startFromPlan(HOUSES[id], { name: id, height: 2.9 }));
      for (const { wall, along, params } of document.elements.filter(({ kind, params }) => kind === "door" && params.outward !== 1)) {
        const two = params.width > 1.2;
        const leaf = params.width / (two ? 2 : 1);
        for (const art of document.elements.filter((element) => element.kind === "art" && element.wall === wall)) {
          const to = (art.along - along) * (two ? Math.sign(art.along - along) : params.hinges === 1 ? 1 : -1);
          const [near, far] = [to - art.params.width / 2, to + art.params.width / 2];
          // Over a sideboard or a bed it may: there the door can't open that far.
          const over = document.elements.some((element) => element.wall !== null && element !== art && element.wall === wall && ["headboard", "fireplace"].includes(element.kind));
          if (!over) expect(near > params.width / 2 + leaf - 0.01 || far < params.width / 2 + 0.01, `${id}: ${art.name}`).toBe(true);
        }
      }
    }
  });

  it("puts nothing in front of a light that is on a wall already", () => {
    const before = startFromPlan(HOUSES.flat, { name: "flat", height: 2.9 });
    const { product } = TEMPLATES[0].build(studioCatalog()).fixtures[0];
    const spots = shellOf(before.room).spaces.flatMap(({ faces }) =>
      faces.flatMap(({ a, b, normal }) => [0.25, 0.5, 0.75].map((share) => ({ product, mount: "wall" as const, position: [a[0] + (b[0] - a[0]) * share, 1.7, a[1] + (b[1] - a[1]) * share] as Vec3, normal: [normal[0], 0, normal[1]] as Vec3 }))),
    );
    const { document } = furnish(addFixtures(before, spots).document);
    expect(document.elements.length).toBeGreaterThan(before.elements.length + 20);
    const hidden = spots.flatMap(({ position, normal }) => {
      const point = position.map((n, i) => n + normal[i] * 0.05);
      return document.elements.slice(before.elements.length).filter((element) => {
        const { origin, x, y, z } = elementFrame(document.room, element);
        const { width, height, depth } = elementSize(element, document.room);
        const [right, up, out] = [x, y, z].map((axis) => axis.reduce((sum, n, i) => sum + n * (point[i] - origin[i]), 0));
        return Math.abs(right) < width / 2 && up > 0 && up < height && (element.wall ? out > -0.02 && out < depth : Math.abs(out) < depth / 2);
      });
    });
    expect(hidden.map(({ name }) => name)).toEqual([]);
  });

  it("takes lights along with a ceiling that it raises", () => {
    const before = startFromPlan(HOUSES.bay, { name: "bay", height: 2.9 });
    const { product } = TEMPLATES[0].build(studioCatalog()).fixtures[0];
    const lit = addFixtures(before, shellOf(before.room).spaces.map(({ middle: [x, z] }) => ({ product, mount: "ceiling" as const, position: [x, 2.9, z] as Vec3, normal: [0, -1, 0] as Vec3 }))).document;
    const { fixtures, room: after } = furnish(lit, { coves: true }).document;
    expect(Math.max(...fixtures.map(({ position }) => position[1]))).toBeGreaterThan(3);
    for (const { position: [x, y, z] } of fixtures) expect(y).toBeCloseTo(ceilingHeightAt(after, x, z), 5);
  });

  it("puts a bed in a room that is all glass, with a way behind it", () => {
    const glass = (wall: number, length: number) => ({ wall, kind: "sliding-door" as const, at: length / 2, width: length - 0.4 });
    const before = room("Primary suite", 7, 6, [glass(0, 7), glass(1, 6), glass(2, 7), glass(3, 6)]);
    const { document, notes } = furnish(before);
    expect(named(document, /^Bed$/)).toHaveLength(1);
    expect(notes).toEqual([]);
    expect(complaints(before, document)).toEqual([]);
  });

  it("finds a small bed where a large one would block the way", () => {
    // Doors at both ends of a room as narrow as many children's rooms are.
    const before = room("Kids", 3.9, 2.5, [{ wall: 0, kind: "door", at: 3.35, width: 0.8 }, { wall: 2, kind: "window", at: 2, width: 1.4, sill: 0.9 }]);
    const { document } = furnish(before);
    expect(named(document, /^Bed$/)).toHaveLength(1);
    expect(complaints(before, document)).toEqual([]);
  });

  it.each([[2.7, 3.2], [2.9, 2.9], [3.1, 4.2]])("finds a table for a dining room of %f by %f m", (w, d) => {
    const before = room("Breakfast", w, d, [{ wall: 2, kind: "door", at: 0.6, width: 0.8 }]);
    const { document, notes } = furnish(before);
    expect(named(document, /^Dining table/)).toHaveLength(1);
    expect(named(document, /^Dining chair/).length).toBeGreaterThan(1);
    expect(notes).toEqual([]);
    expect(complaints(before, document)).toEqual([]);
  });

  it.each(["Powder", "PWDR", "Lavatory"])("puts no shower in a room called %s", (name) => {
    const { document } = furnish(room(name, 2.6, 2.4, [{ wall: 2, kind: "door", at: 0.6, width: 0.8 }]));
    expect(named(document, /^Vanity/)).toHaveLength(1);
    expect(document.elements.filter(({ kind }) => ["shower", "tub", "glass-screen"].includes(kind))).toEqual([]);
  });

  it("gives a room for sitting and eating both", () => {
    const before = room("Living / dining", 6.4, 6.2, [{ wall: 2, kind: "passage", at: 3.2, width: 1.6 }, { wall: 0, kind: "window", at: 3.2, width: 3, sill: 0.6 }]);
    const { document } = furnish(before);
    expect(named(document, /^Sofa/).length).toBeGreaterThan(0);
    expect(named(document, /^Dining table/)).toHaveLength(1);
    expect(complaints(before, document)).toEqual([]);
  });

  it("leaves room to push a dining chair back", () => {
    const sizes = [[6, 5], [6.3, 5.9], [6.6, 6], [7, 5], [7, 6], [8, 5]];
    const both = sizes.map(([w, d]) => room("Living / dining", w, d, [{ wall: 3, kind: "door", at: 0.7, width: 0.85 }, { wall: 1, kind: "door", at: 1.5, width: 0.85 }, { wall: 0, kind: "window", at: w / 2, width: w / 2, sill: 0.5 }, { wall: 2, kind: "window", at: w / 2, width: w / 3, sill: 0.9 }]));
    for (const before of [...both, ...HOMES.map((id) => startFromPlan(HOUSES[id], { name: id, height: 2.9 }))]) {
      const { document } = furnish(before);
      const chairs = named(document, /^Dining chair/);
      if (both.includes(before)) expect(chairs.length).toBeGreaterThan(3);
      const loose = document.elements.filter(({ kind, wall, elevation }) => !wall && kind !== "rug" && elevation < 0.3);
      for (const chair of chairs) {
        const { origin, z } = elementFrame(document.room, chair);
        const back = elementSize(chair, document.room).depth / 2 + 0.35;
        const behind = [origin[0] - z[0] * back, origin[2] - z[2] * back];
        const inTheWay = loose.filter((piece) => {
          const frame = elementFrame(document.room, piece);
          const { width, depth } = elementSize(piece, document.room);
          const [right, out] = [frame.x, frame.z].map((axis) => axis[0] * (behind[0] - frame.origin[0]) + axis[2] * (behind[1] - frame.origin[2]));
          return piece !== chair && Math.abs(right) < width / 2 && Math.abs(out) < depth / 2;
        });
        expect(inTheWay.map(({ name }) => name), `${before.name}: ${chair.name}`).toEqual([]);
      }
    }
  });

  it("doesn't set up a waiting room", () => {
    const before = room("Great room", 11, 8, [{ wall: 2, kind: "passage", at: 5, width: 2 }]);
    const { document } = furnish(before);
    const tables = named(document, /^Side table/);
    const pairs = tables.filter((table) => named(document, /^Armchair/).filter((chair) => apart(chair, table) < 1.2).length === 2);
    for (const pair of pairs) for (const other of pairs) if (pair !== other) expect(apart(pair, other)).toBeGreaterThan(3);
  });

  it("gives a very large bedroom seats of its own", () => {
    const { document } = furnish(room("Primary suite", 9, 7, [{ wall: 2, kind: "double-door", at: 7.5, width: 1.6 }]));
    expect(named(document, /^Bed$/)).toHaveLength(1);
    expect(named(document, /^Sofa/).length).toBeGreaterThan(0);
  });

  it.each(HOMES)("keeps the furnished %s as it is, saved and opened, or with the same plan again", (id) => {
    const { document } = furnish(startFromPlan(HOUSES[id], { name: id, height: 2.9 }), { coves: true });
    expect(parseStudioDocument(JSON.parse(JSON.stringify(document)))).toEqual(document);
    const same = updatePlan(document, { plan: document.room.plan!, openings: openingsOf(document) });
    const spots = ({ elements }: StudioDocument) => elements.filter((element) => !isOpening(element)).map(({ name, along, elevation, x, z }) => [name, ...[along, elevation, x, z].map((n) => Math.round(n * 1e5) / 1e5 + 0)]);
    expect(spots(same)).toEqual(spots(document));
  });

  it("loses nothing and puts nothing into a wall when a wall of the plan moves", () => {
    const base = startFromPlan(HOUSES.flat, { name: "flat", height: 2.9 });
    const { document } = furnish(base);
    for (const by of [-0.4, 0.5]) {
      const next = updatePlan(document, moveWall({ plan: document.room.plan!, openings: openingsOf(document) }, "w7", by));
      expect(next.elements).toHaveLength(document.elements.length);
      const found = complaints({ ...base, elements: next.elements.filter(isOpening) }, next);
      expect(found.filter((text) => /shell|outside|no room/.test(text))).toEqual([]);
    }
  });
});
