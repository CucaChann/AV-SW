import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { extentOf, halfHeightOf, reachOf, shortestDrop } from "../catalog/bodies";
import { FORMS } from "../catalog/forms";
import { HOUSES } from "../plan/testing/houses";
import { emptyDraft, moveWall, removeWall, setRoom, settle, splitWall } from "../plan/edit";
import { distance, distanceToSegment, dot2 } from "../plan/geometry";
import type { FloorPlan, PlanDraft, Point } from "../plan/types";
import { buildScene } from "../scene/build";
import { ceilingHeightAt, elementFrame, faceOf } from "../scene/frames";
import { ceilingSlots } from "../scene/planRoom";
import { roomOf } from "../scene/roomOf";
import { finishOf, isIn, shellOf } from "../scene/shell";
import { isOpening, openingsOf, startFromPlan } from "./fromPlan";
import { addElement, addFixtures, addRun, addZone, defaultChoice } from "./operations";
import { elementSize, mountFor } from "./placement";
import { assignRooms, updateEveryRoom, updatePlan, updatePlanRoom, updateRoom, wentWithRooms } from "./roomChange";
import { parseStudioDocument } from "./schema";
import { holderFinder } from "./standing";
import { TEMPLATES } from "./templates";
import type { CeilingSpec, Fixture, Room, StudioDocument, Vec3 } from "./types";

const catalog = studioCatalog();
const great = TEMPLATES[0].build(catalog);
const { product } = great.fixtures.find(({ mount }) => mount === "ceiling")!;
const strip = great.runs[0].product;
const cove: CeilingSpec = { type: "tray", border: 0.6, rise: 0.25, trough: 0.15, lip: 0.07 };

const start = (draft: PlanDraft) => startFromPlan(draft, { name: "Home", height: 2.8 });
const spaceOf = (room: Room, name: string) => shellOf(room).spaces.find((space) => space.name === name)!;
const draftOf = (document: StudioDocument, plan: FloorPlan = document.room.plan!): PlanDraft => ({ plan, openings: openingsOf(document) });
const lengthOf = ({ corners, walls }: FloorPlan, id: string) => {
  const { from, to } = walls.find((wall) => wall.id === id)!;
  const [a, b] = [from, to].map((end) => corners.find((corner) => corner.id === end)!);
  return distance([a.x, a.z], [b.x, b.z]);
};
/** The plan with some corners somewhere else. */
const bent = (plan: FloorPlan, move: (x: number, z: number) => [number, number]): FloorPlan => ({
  ...plan,
  corners: plan.corners.map((corner) => {
    const [x, z] = move(corner.x, corner.z);
    return { ...corner, x, z };
  }),
});

/** The flat with a light, a picture, a sofa and a wall light in its first bedroom. */
function furnished() {
  const empty = start(HOUSES.flat);
  const bedroom = spaceOf(empty.room, "Bedroom 1");
  const [x, z] = bedroom.middle;
  const east = bedroom.faces.find(({ normal }) => normal[0] < -0.9)!;
  const middle: Vec3 = [(east.a[0] + east.b[0]) / 2, 1.6, (east.a[1] + east.b[1]) / 2];
  const lit = addFixtures(empty, [
    { product, mount: "ceiling", position: [x, 2.8, z], normal: [0, -1, 0] },
    { product, mount: "wall", position: middle, normal: [-1, 0, 0] },
  ]).document;
  const piece = { wall: null, along: 0, x: 0, z: 0, rotation: 0, elevation: 0, finishes: {} };
  const hung = addElement(lit, { ...piece, kind: "art", name: "Picture", wall: east.id, along: -1.2, elevation: 1.2, params: { width: 0.6, height: 0.8 } }).document;
  const home = addElement(hung, { ...piece, kind: "rug", name: "Rug", x: x + 1, z, params: { width: 1.5, depth: 1 } }).document;
  return { home, east };
}

describe("a ceiling that moves", () => {
  it("leaves the light of a pendant where it was, on a longer or a shorter cable", () => {
    const pendant = defaultChoice(catalog.get("generic-pendant-cylinder")!);
    const { height } = great.room;
    const { document } = addFixtures({ ...great, fixtures: [] }, [{ product: pendant, mount: "pendant", position: [0, ceilingHeightAt(great.room, 0, 0), 0], normal: [0, -1, 0], drop: 1 }]);
    const [before] = document.fixtures;
    const light = ({ position, drop }: Fixture) => position[1] - drop;
    for (const change of [0.4, -0.3]) {
      const [after] = updateRoom(document, { height: height + change }).fixtures;
      expect(after.position[1]).toBeCloseTo(before.position[1] + change, 6);
      expect(light(after)).toBeCloseTo(light(before), 6);
    }
  });
});

describe("a room that gets smaller or lower", () => {
  const empty: StudioDocument = { ...great, elements: [], fixtures: [], runs: [], room: { ...great.room, width: 6.1, depth: 4.9, height: 2.75, ceiling: { ...cove, type: "flat" } } };
  const { width, depth, height } = empty.room;
  // One of every kind, and the widest pendant of a maker.
  const looks = [
    ...catalog.families.filter(({ id, options }) => id.startsWith("generic-") && options[0].form !== "linear").map((family) => ({ family, option: family.options[0] })),
    ...catalog.families.flatMap((family) => family.options.filter(({ shade }) => shade).map((option) => ({ family, option }))).sort((one, two) => reachOf(two) - reachOf(one)).slice(0, 1),
  ];
  const facing: Record<Fixture["mount"], Vec3> = { ceiling: [0, -1, 0], pendant: [0, -1, 0], floor: [0, 1, 0], wall: [0, 0, 1] };
  /** A light near the east wall: on the ceiling, on the floor, or high up on the north wall. A long one points at the east wall. */
  const beside = (look: (typeof looks)[number], off: number) => {
    const mount = mountFor(look.option);
    const y = { ceiling: height, pendant: height, floor: 0, wall: height - halfHeightOf(look) - 0.02 }[mount];
    const position: Vec3 = [width / 2 - off, y, mount === "wall" ? -depth / 2 : 1.6];
    return addFixtures(empty, [{ product: defaultChoice(look.family, look.option), mount, position, normal: facing[mount], heading: 90, drop: shortestDrop(look) + 0.2 }]).document;
  };

  it("keeps every light clear of the walls by its own size", () => {
    expect(looks.length).toBeGreaterThan(18);
    for (const look of looks) {
      const name = `${look.family.name}, ${look.option.label}`;
      const from = beside(look, 1);
      const [{ position }] = updateRoom(from, { width: width - 1.9 }, catalog).fixtures;
      expect((width - 1.9) / 2 - position[0], name).toBeGreaterThanOrEqual(reachOf(look) - 1e-6);
      expect(position[2], name).toBe(from.fixtures[0].position[2]);
    }
  });

  it("keeps what is high on a wall, and what hangs, under a ceiling that comes down", () => {
    for (const look of looks) {
      const name = `${look.family.name}, ${look.option.label}`;
      const from = beside(look, 1);
      const [{ position, drop, mount }] = updateRoom(from, { height: height - 0.5 }, catalog).fixtures;
      if (mount === "wall") expect(height - 0.5 - position[1], name).toBeGreaterThanOrEqual(halfHeightOf(look));
      if (mount === "pendant") expect(drop, name).toBeGreaterThanOrEqual(extentOf(look).above);
    }
  });

  it("leaves a light alone that somebody put closer to a wall, unless that wall moves", () => {
    for (const look of looks.filter(({ option }) => !FORMS[option.form].turns)) {
      const close = beside(look, 0.04);
      const [from] = close.fixtures;
      for (const change of [{ height: height + 0.3 }, { depth: depth + 1 }]) {
        const [{ position }] = updateRoom(close, change, catalog).fixtures;
        expect(position[0], `${look.family.name}, ${JSON.stringify(change)}`).toBe(from.position[0]);
      }
    }
  });
});

describe("a floor plan that changes", () => {
  it("stays the same when nothing changed", () => {
    const { home } = furnished();
    const same = updatePlan(home, draftOf(home));
    expect(same.room).toEqual(home.room);
    const order = <T extends { id: string }>(items: T[]) => [...items].sort((a, b) => a.id.localeCompare(b.id));
    const rounded = (value: unknown) => JSON.parse(JSON.stringify(value), (_, item) => (typeof item === "number" ? Math.round(item * 1e6) / 1e6 + 0 : item));
    expect(rounded(order(same.elements))).toEqual(rounded(order(home.elements)));
    expect(rounded(same.fixtures)).toEqual(rounded(home.fixtures));
  });

  it("takes everything on a wall along with that wall, and leaves the rest where it is", () => {
    const { home, east } = furnished();
    const edge = Math.max(...home.room.plan!.corners.map(({ x }) => x));
    // The whole east side of the flat goes out by half a metre.
    const next = updatePlan(home, draftOf(home, bent(home.room.plan!, (x, z) => [x > edge - 0.01 ? x + 0.5 : x, z])));
    const moved = faceOf(next.room, east.id);
    expect(moved.a[0]).toBeCloseTo(east.a[0] + 0.5, 6);
    const [ceiling, wall] = next.fixtures;
    expect(ceiling).toEqual(home.fixtures[0]);
    expect(wall.position[0]).toBeCloseTo(home.fixtures[1].position[0] + 0.5, 6);
    expect(wall.position.slice(1)).toEqual(home.fixtures[1].position.slice(1).map((value) => expect.closeTo(value, 6)));
    const named = (document: StudioDocument, name: string) => document.elements.find((item) => item.name === name)!;
    expect(elementFrame(next.room, named(next, "Picture")).origin[2]).toBeCloseTo(elementFrame(home.room, named(home, "Picture")).origin[2], 6);
    expect(named(next, "Rug")).toEqual(named(home, "Rug"));
    expect(next.room.width).toBeCloseTo(home.room.width + 1, 6);
  });

  it("brings things in when their room gets smaller", () => {
    const { home, east } = furnished();
    const edge = Math.max(...home.room.plan!.corners.map(({ x }) => x));
    const next = updatePlan(home, draftOf(home, bent(home.room.plan!, (x, z) => [x > edge - 0.01 ? x - 1.6 : x, z])));
    const bedroom = spaceOf(next.room, "Bedroom 1");
    const rug = next.elements.find(({ name }) => name === "Rug")!;
    const right = rug.x + elementSize(rug, next.room).width / 2;
    expect(right).toBeLessThanOrEqual(faceOf(next.room, east.id).a[0] + 1e-6);
    expect(isIn(bedroom, [rug.x, rug.z])).toBe(true);
  });

  it("cuts a kitchen to a wall that got shorter", () => {
    const empty = start(HOUSES.flat);
    const south = spaceOf(empty.room, "Kitchen").faces.find(({ normal }) => normal[1] < -0.9)!;
    const piece = { wall: south.id, along: 0, x: 0, z: 0, rotation: 0, elevation: 0, finishes: {} };
    const home = addElement(empty, { ...piece, kind: "kitchen", name: "Cabinets", params: { width: south.length } }).document;
    const partition = empty.room.plan!.corners.filter(({ x, z }) => Math.abs(x - south.a[0]) + Math.abs(x - south.b[0]) < south.length + 0.4 && z > 0 && x > -4);
    expect(partition.length).toBeGreaterThan(0);
    const next = updatePlan(home, draftOf(home, bent(home.room.plan!, (x, z) => [Math.abs(x - Math.max(...[south.a, south.b].map((p) => p[0]))) < 0.2 ? x - 0.5 : x, z])));
    const [cabinets] = next.elements.filter(({ kind }) => kind === "kitchen");
    const { length } = faceOf(next.room, cabinets.wall!);
    expect(length).toBeCloseTo(south.length - 0.5, 1);
    expect(elementSize(cabinets, next.room).width).toBeCloseTo(length, 3);
    expect(cabinets.along).toBeCloseTo(0, 5);
    // One that fits keeps its size.
    expect(updatePlan(home, draftOf(home)).elements.find(({ kind }) => kind === "kitchen")!.params).toEqual({ width: south.length });
    // What stood at the end of the counter stands on the shorter one.
    for (const end of [1, -1]) {
      const { origin, x, z } = elementFrame(home.room, home.elements.find(({ kind }) => kind === "kitchen")!);
      const [side, out] = [end * (south.length / 2 - 0.2), 0.3];
      const bowl = addElement(home, { ...piece, wall: null, kind: "model", name: "Bowl", modelId: "fruit-bowl-pomegranates", params: {}, x: origin[0] + x[0] * side + z[0] * out, z: origin[2] + x[2] * side + z[2] * out, elevation: 0.92 }).document;
      const holds = (document: StudioDocument) => holderFinder(document)(document.elements.find(({ name }) => name === "Bowl")!)?.kind;
      expect(holds(bowl)).toBe("kitchen");
      expect(holds(updatePlan(bowl, draftOf(bowl, next.room.plan)))).toBe("kitchen");
    }
  });

  it("keeps the looks of doors and windows, and gives new ones their own", () => {
    const { home } = furnished();
    const [first] = home.elements;
    const painted: StudioDocument = { ...home, elements: home.elements.map((item) => (item === first ? { ...item, name: "Front door", params: { ...item.params, open: 40 }, finishes: { leaf: "walnut" } } : item)) };
    const draft = draftOf(painted);
    const { plan } = draft;
    const outside = plan.walls[0];
    const next = updatePlan(painted, { plan, openings: [...draft.openings, { id: "new", wallId: outside.id, kind: "window", at: 0.9, width: 0.6, sill: 1, head: 2 }] });
    const door = next.elements.find(({ id }) => id === first.id)!;
    expect(door.name).toBe("Front door");
    expect(door.params.open).toBe(40);
    expect(door.finishes).toEqual({ leaf: "walnut" });
    expect(next.elements.find(({ id }) => id === "new")).toMatchObject({ kind: "window", elevation: 1 });
    expect(next.elements).toHaveLength(painted.elements.length + 1);
  });

  it("lets doors go with their wall", () => {
    const { home } = furnished();
    const draft = draftOf(home);
    const [gone] = draft.openings;
    const plan: FloorPlan = { ...draft.plan, walls: draft.plan.walls.map((wall) => (wall.id === gone.wallId ? { ...wall, open: true, thickness: 0 } : wall)) };
    const next = updatePlan(home, { plan, openings: draft.openings.filter(({ wallId }) => wallId !== gone.wallId) });
    expect(next.elements.some(({ id }) => id === gone.id)).toBe(false);
    expect(() => buildScene(next)).not.toThrow();
  });

  it.each(Object.entries(HOUSES))("keeps the light in the coves of the %s when a wall moves a little", (_, draft) => {
    const home = updateRoom(start(draft), { ceiling: cove });
    const { slots } = buildScene(home);
    const lit = slots.filter(({ kind }) => kind === "cove").reduce((document, slot) => addRun(document, { product: strip, slot }).document, home);
    expect(lit.runs.length).toBeGreaterThan(8);
    const low = Math.min(...home.room.plan!.corners.map(({ z }) => z));
    const next = updatePlan(lit, draftOf(lit, bent(lit.room.plan!, (x, z) => [x, z < low + 0.01 ? z - 0.2 : z])));
    expect(next.runs.map(({ slotId }) => slotId)).toEqual(lit.runs.map(({ slotId }) => slotId));
    // A flat ceiling has no cove for them.
    expect(updateRoom(lit, { ceiling: { type: "flat" } }).runs).toEqual([]);
  });

  describe.each(Object.entries(HOUSES))("with light in every cove of the %s", (_, draft) => {
    const home = updateRoom(start(settle(emptyDraft(), draft)), { ceiling: cove });
    const covesOf = ({ room }: StudioDocument) => shellOf(room).spaces.flatMap(ceilingSlots);
    const lit = covesOf(home).reduce((document, slot) => addRun(document, { product: strip, slot }).document, home);
    const walls = lit.room.plan!.walls;
    const rooms = new Set(covesOf(home).map((slot) => roomOf(home.room, slot).id));
    /** Every edge in rooms that had light has one, which is where that edge is now. */
    const isLit = (next: StudioDocument) => {
      const place = ({ start, end }: { start: Vec3; end: Vec3 }) => [start, end];
      const edges = covesOf(next).filter((slot) => rooms.has(roomOf(next.room, slot).id));
      expect(new Map(next.runs.map((run) => [run.slotId, place(run)]))).toEqual(new Map(edges.map((slot) => [slot.id, place(slot)])));
      expect(next.runs).toHaveLength(edges.length);
      expect(new Set(next.runs.map(({ tag }) => tag)).size).toBe(next.runs.length);
    };

    it("keeps all of it when a wall is cut", () => {
      for (const { id } of walls) {
        const next = updatePlan(lit, splitWall(draftOf(lit), id, lengthOf(lit.room.plan!, id) / 2));
        isLit(next);
        expect(next.runs.map(({ id: run }) => run)).toEqual(lit.runs.map(({ id: run }) => run));
      }
    });

    it("has light along every edge when a wall moves by a foot", () => {
      for (const { id } of walls) for (const by of [0.3, -0.3]) isLit(updatePlan(lit, moveWall(draftOf(lit), id, by)));
    });
  });

  it("leaves an edge dark that has no light", () => {
    const home = updateRoom(start(HOUSES.flat), { ceiling: cove });
    const [dark, ...others] = buildScene(home).slots.filter(({ id }) => id.startsWith("room/ceiling-r0/"));
    const lit = others.reduce((document, slot) => addRun(document, { product: strip, slot }).document, home);
    const wall = dark.id.split("/")[2];
    const next = updatePlan(lit, splitWall(draftOf(lit), wall, 1));
    expect(next.runs.map(({ slotId }) => slotId)).toEqual(lit.runs.map(({ slotId }) => slotId));
    expect(updatePlan(lit, moveWall(draftOf(lit), wall, -0.3)).runs).toHaveLength(lit.runs.length);
  });

  it("keeps the paint of a wall on it when it is cut, and when others end on it in new places", () => {
    const home = start(HOUSES.villa);
    const { faces } = shellOf(home.room);
    const colors = new Map([...faces.keys()].map((id, i) => [id, ["paint-sage", "paint-navy", "paint-clay"][i % 3]]));
    const painted: StudioDocument = { ...home, room: { ...home.room, finishes: { ...home.room.finishes, ...Object.fromEntries(colors) } } };
    for (const { id } of home.room.plan!.walls) {
      for (const draft of [splitWall(draftOf(painted), id, lengthOf(home.room.plan!, id) / 3), moveWall(draftOf(painted), id, -0.05)]) {
        const { room } = updatePlan(painted, draft);
        for (const face of shellOf(room).faces.values()) {
          const middle = (of: { a: Point; b: Point }): Point => [(of.a[0] + of.b[0]) / 2, (of.a[1] + of.b[1]) / 2];
          const was = [...faces.values()].filter(({ spaceId, normal }) => spaceId === face.spaceId && dot2(normal, face.normal) > 0.9).sort((one, two) => distanceToSegment(one.a, one.b, middle(face)) - distanceToSegment(two.a, two.b, middle(face)))[0];
          expect([id, face.id, finishOf(room, face.id)]).toEqual([id, face.id, colors.get(was.id)]);
        }
      }
    }
  });

  it("follows the ceiling of each room", () => {
    const { home } = furnished();
    const { plan } = home.room;
    const id = spaceOf(home.room, "Bedroom 1").id;
    const next = updatePlan(home, draftOf(home, { ...plan!, rooms: plan!.rooms.map((room) => (room.id === id ? { ...room, height: 3.4 } : room)) }));
    const [{ position }] = next.fixtures;
    expect(position[1]).toBeCloseTo(3.4, 6);
    expect(ceilingHeightAt(next.room, position[0], position[2])).toBeCloseTo(3.4, 6);
  });

  it("changes one room, or all of them", () => {
    const { home } = furnished();
    const { id } = spaceOf(home.room, "Bedroom 1");
    const named = updatePlanRoom(home, id, { name: "Guest room" });
    expect(spaceOf(named.room, "Guest room").id).toBe(id);
    // A name moves nothing.
    expect(named.elements).toBe(home.elements);
    expect(named.fixtures).toBe(home.fixtures);
    const high = updatePlanRoom(home, id, { height: 3.3 });
    expect(shellOf(high.room).spaces.filter(({ height }) => height === 3.3)).toHaveLength(1);
    expect(high.fixtures.map(({ position }) => position[1])).toEqual([3.3, home.fixtures[1].position[1]]);
    const even = updateEveryRoom(updatePlanRoom(high, id, { ceiling: { type: "flat" } }), { height: 2.6 });
    expect(new Set(shellOf(even.room).spaces.map(({ height }) => height))).toEqual(new Set([2.6]));
    expect(even.fixtures[0].position[1]).toBe(2.6);
    // What wasn't asked for stays as it was in each room.
    expect(even.room.plan!.rooms.find((room) => room.id === id)!.ceiling).toEqual({ type: "flat" });
    expect(updatePlanRoom(great, "", { height: 3 })).toBe(great);
    expect(updateEveryRoom(great, { height: 3 }).room.height).toBe(3);
  });
});

describe("a room that goes", () => {
  /** Three rooms with coves, each with a downlight, a lamp on a sideboard, a picture with a light on the wall beside it, and light in its cove. */
  const home = (() => {
    let home = updateRoom(start(HOUSES.bay), { ceiling: cove });
    const { slots } = buildScene(home);
    const lamp = defaultChoice(catalog.get("generic-table-lamp")!);
    for (const space of shellOf(home.room).spaces) {
      const [x, z] = space.middle;
      const wall = [...space.faces].sort((one, two) => two.length - one.length)[0];
      const [nx, nz] = wall.normal;
      const piece = { along: 0, x, z, rotation: 0, elevation: 0, params: {}, finishes: {} };
      const zoned = ["Downlights", "Cove"].map((name) => {
        const added = addZone(home, name, "phase", space.id);
        home = added.document;
        return added.id;
      });
      const board = addElement(home, { ...piece, kind: "model", modelId: "sideboard-slatted-walnut", name: `Sideboard, ${space.name}`, wall: null }).document;
      const top = elementSize(board.elements[board.elements.length - 1], home.room).height;
      home = addElement(board, { ...piece, kind: "art", name: `Picture, ${space.name}`, wall: wall.id, elevation: 1.2, along: 0.5 }).document;
      home = addFixtures(home, [
        { product, mount: "ceiling", position: [x + 0.5, ceilingHeightAt(home.room, x + 0.5, z), z], normal: [0, -1, 0], zoneId: zoned[0] },
        { product: lamp, mount: "floor", position: [x, top, z], normal: [0, 1, 0], zoneId: zoned[0] },
        { product, mount: "wall", position: [(wall.a[0] + wall.b[0]) / 2 - wall.right[0], 1.7, (wall.a[1] + wall.b[1]) / 2 - wall.right[1]], normal: [nx, 0, nz], zoneId: zoned[0] },
      ]).document;
      for (const slot of slots.filter(({ id }) => id.startsWith(`room/ceiling-${space.id}/`))) home = addRun(home, { product: strip, slot, zoneId: zoned[1] }).document;
    }
    return home;
  })();
  const bedroom = spaceOf(home.room, "Bedroom");
  const inside = (document: StudioDocument, id: string) => [...document.fixtures, ...document.runs, ...document.elements].filter((item) => !("kind" in item && isOpening(item)) && roomOf(document.room, item).id === id);
  const own = new Set(inside(home, bedroom.id).map(({ id }) => id));
  const without = (wall: string) => updatePlan(home, removeWall(draftOf(home), wall));
  const places = (document: StudioDocument) => document.fixtures.map(({ id, position }) => [id, ...position.map((value) => Math.round(value * 1e4) / 1e4)]);

  it("takes along what was in it, and the zones that were only for it", () => {
    expect(own.size).toBe(5 + 4);
    // The one outer wall that only the bedroom has.
    const next = without("w0");
    expect(shellOf(next.room).spaces.map(({ name }) => name)).toEqual(["Kitchen", "Living room"]);
    expect([...next.fixtures, ...next.runs, ...next.elements].filter(({ id }) => own.has(id))).toEqual([]);
    // Everything else is where it was.
    expect(places(next)).toEqual(places(home).filter(([id]) => !own.has(id as string)));
    expect(next.elements.filter((item) => !isOpening(item))).toHaveLength(4);
    expect(next.zones.map(({ roomId }) => roomId)).not.toContain(bedroom.id);
    expect(next.zones).toHaveLength(home.zones.length - 2);
    for (const { zones } of next.scenes) expect(Object.keys(zones).sort()).toEqual(next.zones.map(({ id }) => id).sort());
    expect(() => parseStudioDocument(JSON.parse(JSON.stringify(next)))).not.toThrow();
    expect(wentWithRooms(home, next)).toBe("3 lights, 4 linear runs and 2 pieces of furniture went with Bedroom. Undo brings them back.");
  });

  it("does the same when it becomes a closed space", () => {
    const next = updatePlan(home, setRoom(draftOf(home), bedroom.id, { shaft: true }));
    expect([...next.fixtures, ...next.runs, ...next.elements].filter(({ id }) => own.has(id))).toEqual([]);
    expect(next.fixtures).toHaveLength(home.fixtures.length - 3);
  });

  it("leaves everything where it is when the next room takes its place, and hands over the zones", () => {
    const next = without("w9");
    const [living] = shellOf(next.room).spaces.filter(({ name }) => name === "Living room");
    expect(shellOf(next.room).spaces).toHaveLength(2);
    const loose = (document: StudioDocument) => places(document).filter(([id]) => home.fixtures.find((item) => item.id === id)!.mount !== "wall");
    expect(loose(next).map(([id, x, , z]) => [id, x, z])).toEqual(loose(home).map(([id, x, , z]) => [id, x, z]));
    expect(next.elements.filter((item) => !isOpening(item))).toHaveLength(6);
    expect(next.zones.filter(({ roomId }) => roomId === living.id).map(({ name }) => name).sort()).toEqual(["Cove", "Cove 2", "Downlights", "Downlights 2"]);
    // The cove of what is one room now has light along every side.
    const { slots } = buildScene(next);
    const lit = next.runs.map(({ slotId }) => slotId);
    expect(new Set(lit).size).toBe(lit.length);
    expect(slots.filter(({ id }) => id.startsWith(`room/ceiling-${living.id}/`)).filter(({ id }) => !lit.includes(id))).toEqual([]);
  });

  it("leaves a home without lights one empty zone to start with", () => {
    const only = { ...home, fixtures: home.fixtures.filter(({ id }) => own.has(id)), runs: [], zones: home.zones.filter(({ roomId }) => roomId === bedroom.id) };
    const next = updatePlan(only, removeWall(draftOf(only), "w0"));
    expect(next.fixtures).toEqual([]);
    expect(next.zones.map(({ name, roomId }) => [name, roomId])).toEqual([["Zone 1", undefined]]);
    expect(wentWithRooms(only, next)).toBe("3 lights and 2 pieces of furniture went with Bedroom. Undo brings them back.");
  });

  it("says nothing when nothing went", () => {
    expect(wentWithRooms(home, updatePlan(home, draftOf(home)))).toBe("");
    const empty = start(HOUSES.bay);
    expect(wentWithRooms(empty, updatePlan(empty, removeWall(draftOf(empty), "w0")))).toBe("");
  });
});

describe("what rooms are for", () => {
  const nameless = (names: string[]) => {
    const { room, ...rest } = start(HOUSES.flat);
    const plan = room.plan!;
    const rooms = plan.rooms.map((own, i) => ({ ...own, name: names[i] ?? `Room ${i + 1}` }));
    return { ...rest, room: { ...room, plan: { ...plan, rooms }, finishes: Object.fromEntries(Object.entries(room.finishes).filter(([key]) => !key.includes("/"))) as Room["finishes"] } };
  };
  const roomsOf = ({ room }: StudioDocument) => room.plan!.rooms.map(({ name, use }) => [name, use]);

  it("names those that only have a number, and gives wet ones a floor for that", () => {
    const home = nameless(["Bedroom"]);
    const [, one, two, three] = home.room.plan!.rooms;
    const next = assignRooms(home, { [one.id]: "bedroom", [two.id]: "bath", [three.id]: "bedroom" });
    expect(roomsOf(next).slice(0, 5)).toEqual([["Bedroom", undefined], ["Bedroom 2", undefined], ["Bath", undefined], ["Bedroom 3", undefined], ["Room 5", undefined]]);
    expect(next.room.finishes).toMatchObject({ [`floor/${two.id}`]: "limestone" });
    expect(next.room.finishes).not.toHaveProperty(`floor/${one.id}`);
    // A floor that someone chose stays.
    const chosen = updateRoom(home, { finishes: { ...home.room.finishes, [`floor/${two.id}`]: "oak-smoked" } as Room["finishes"] });
    expect(assignRooms(chosen, { [two.id]: "bath" }).room.finishes).toMatchObject({ [`floor/${two.id}`]: "oak-smoked" });
  });

  it("keeps real names and remembers the use, until the room gets another name", () => {
    const home = nameless(["Owner's retreat", "Bedroom 4"]);
    const [retreat, fourth] = home.room.plan!.rooms;
    const next = assignRooms(home, { [retreat.id]: "bedroom", [fourth.id]: "office" });
    expect(roomsOf(next).slice(0, 2)).toEqual([["Owner's retreat", "bedroom"], ["Bedroom 4", "office"]]);
    expect(shellOf(next.room).spaces.find(({ id }) => id === fourth.id)!.use).toBe("office");
    expect(roomsOf(updatePlanRoom(next, fourth.id, { height: 3 }))[1]).toEqual(["Bedroom 4", "office"]);
    expect(roomsOf(updatePlanRoom(next, fourth.id, { name: "Guest room" }))[1]).toEqual(["Guest room", undefined]);
    // Back to what its name says.
    expect(roomsOf(assignRooms(next, { [fourth.id]: "bedroom" }))[1]).toEqual(["Bedroom 4", undefined]);
  });

  it("changes nothing when nothing new is said, or in a single room", () => {
    const home = start(HOUSES.flat);
    const bedroom = home.room.plan!.rooms.find(({ name }) => name === "Bedroom 1")!;
    expect(assignRooms(home, { [bedroom.id]: "bedroom" }).room.plan!.rooms).toEqual(home.room.plan!.rooms);
    expect(assignRooms(great, { "": "living" })).toBe(great);
  });
});
