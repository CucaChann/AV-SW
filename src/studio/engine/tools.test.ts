import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { addFixtures, addRun } from "../model/operations";
import { elementSize } from "../model/placement";
import { StudioStore } from "../model/store";
import { TEMPLATES } from "../model/templates";
import type { StudioDocument, Vec3 } from "../model/types";
import { feet, inches } from "../model/units";
import { wallLength } from "../scene/frames";
import type { StudioEngine } from "./studioEngine";
import { StudioTools } from "./tools";

const catalog = studioCatalog();
const template = (id: string) => TEMPLATES.find((item) => item.id === id)!.build(catalog);

/** The tools with only the parts of the 3D view they need: seen from the south, and pointed at from straight above, 100 pixels to a metre. */
function studio(document: StudioDocument) {
  const store = new StudioStore(document);
  const listeners = new Map<string, (event: object) => void>();
  const root = {
    addEventListener: (name: string, listener: (event: object) => void) => listeners.set(name, listener),
    setPointerCapture: () => {},
    hasPointerCapture: () => false,
  };
  const canvas = { parentElement: root, dataset: {} };
  let pointed: { kind: "element"; id: string } | null = null;
  const engine = {
    canvas,
    rig: { mode: "orbit", pose: () => ({ position: [0, 1.5, 3], target: [0, 1.5, -3] }), setEnabled: () => {} },
    pickables: [],
    meshesOf: () => [],
    setOverlay: () => {},
    pick: (x: number, y: number) => pointed && { point: [x / 100, 0.3, y / 100], normal: [0, 1, 0], owner: pointed },
    pickLight: () => store.getState().selection,
    ray: (x: number, y: number) => ({ origin: [x / 100, 5, y / 100], direction: [0, -1, 0] }),
  };
  const tools = new StudioTools(engine as unknown as StudioEngine, store, () => catalog);
  const send = (name: string, [x, , z]: Vec3, target: object = canvas) =>
    listeners.get(name)!({ button: 0, isPrimary: true, pointerId: 1, pointerType: "mouse", clientX: x * 100, clientY: z * 100, target });
  return {
    store,
    tools,
    element: (id: string) => store.document.elements.find((item) => item.id === id)!,
    named: (name: string) => store.document.elements.find((item) => item.name === name)!,
    select: (id: string) => store.select({ kind: "element", id }),
    /** Presses on the selected piece, or on a handle, moves in a few steps and lets go. */
    drag(id: string, from: Vec3, to: Vec3, handle?: string) {
      pointed = { kind: "element", id };
      send("pointerdown", from, handle ? { dataset: { marker: handle } } : canvas);
      for (const part of [0.3, 0.7, 1]) send("pointermove", from.map((value, i) => value + (to[i] - value) * part) as Vec3);
      send("pointerup", to);
    },
  };
}

describe("arrow keys", () => {
  it("keep all of a wall piece on its wall", () => {
    const { store, tools, element, select } = studio(template("great-room"));
    const { room } = store.document;
    select("shelves-left");
    const spare = (wallLength(room, "north") - elementSize(element("shelves-left"), room).width) / 2;
    for (let i = 0; i < 12; i += 1) tools.nudge(-1, 0, feet(1));
    expect(element("shelves-left").along).toBeCloseTo(-spare);
    for (let i = 0; i < 40; i += 1) tools.nudge(1, 0, feet(1));
    expect(element("shelves-left").along).toBeCloseTo(spare);
  });

  it("move by exactly one step, and only lift what hangs", () => {
    const { tools, element, named, select } = studio(template("great-room"));
    const { along } = element("shelves-left");
    select("shelves-left");
    tools.nudge(1, 0);
    expect(element("shelves-left").along).toBeCloseTo(along + inches(1), 9);
    tools.nudge(0, 1, feet(1));
    expect(element("shelves-left").elevation).toBe(0);
    const art = named("Art over the fireplace");
    select(art.id);
    tools.nudge(0, 1);
    expect(element(art.id).elevation).toBeCloseTo(art.elevation + inches(1), 9);
  });

  it("stop furniture where its side meets the wall", () => {
    const { store, tools, element, named, select } = studio(template("great-room"));
    const { room } = store.document;
    const sofa = named("Sofa, right");
    select(sofa.id);
    for (let i = 0; i < 40; i += 1) tools.nudge(1, 1, feet(1));
    // Turned a quarter, its depth points at the east wall.
    const { width, depth } = elementSize(sofa, room);
    expect(element(sofa.id).x).toBeCloseTo((room.width - depth) / 2);
    expect(element(sofa.id).z).toBeCloseTo((width - room.depth) / 2);
  });

  it("take along what stands on a piece", () => {
    const { store, tools, element, named, select } = studio(template("great-room"));
    const table = named("Side table");
    const lamp = store.document.fixtures.find((item) => item.mount === "floor" && item.position[1] > 0.1)!;
    select(table.id);
    tools.nudge(1, 0, feet(1));
    tools.nudge(0, 1);
    expect(element(table.id)).toMatchObject({ x: table.x + feet(1), z: table.z - inches(1) });
    const { position } = store.document.fixtures.find((item) => item.id === lamp.id)!;
    expect(position[0]).toBeCloseTo(lamp.position[0] + feet(1), 9);
    expect(position[1]).toBe(lamp.position[1]);
    expect(position[2]).toBeCloseTo(lamp.position[2] - inches(1), 9);
  });
});

describe("arrow keys on a light", () => {
  /** Selects a light, sends the arrow keys and says where it ends up. */
  const nudged = (document: StudioDocument, id: string, ...steps: Array<[number, number, number?]>) => {
    const { store, tools } = studio(document);
    store.select({ kind: "fixture", id });
    for (const [right, up, step] of steps) tools.nudge(right, up, step);
    return store.document.fixtures.find((item) => item.id === id)!.position;
  };

  it("keep one under a cabinet at its height", () => {
    const kitchen = template("kitchen");
    const product = kitchen.fixtures[0].product;
    const at: Vec3 = [0.889, 1.438, -2.7];
    const { document, ids } = addFixtures(kitchen, [{ product, mount: "ceiling", position: at, normal: [0, -1, 0] }]);
    const [x, y, z] = nudged(document, ids[0], [1, 0], [0, 1]);
    expect(x).toBeCloseTo(at[0] + inches(1), 9);
    expect(y).toBe(at[1]);
    expect(z).toBeCloseTo(at[2] - inches(1), 9);
  });

  it("keep one on the ceiling up there, and inside the room", () => {
    const kitchen = template("kitchen");
    const light = kitchen.fixtures.find((item) => item.mount === "ceiling")!;
    const steps = Array.from({ length: 60 }, (): [number, number, number] => [1, 1, feet(1)]);
    const [x, y, z] = nudged(kitchen, light.id, ...steps);
    const { room } = kitchen;
    expect(y).toBe(light.position[1]);
    expect(x).toBeLessThan(room.width / 2);
    expect(z).toBeGreaterThan(-room.depth / 2);
  });

  it("move one on a wall up and along it", () => {
    const document = template("bath");
    const sconce = document.fixtures.find((item) => item.mount === "wall")!;
    const [x, y, z] = nudged(document, sconce.id, [1, 0], [0, 1]);
    expect(x).toBeCloseTo(sconce.position[0] + inches(1), 9);
    expect(y).toBeCloseTo(sconce.position[1] + inches(1), 9);
    expect(z).toBe(sconce.position[2]);
  });
});

describe("linear light", () => {
  /** A room with one run drawn on the ceiling. */
  function drawn() {
    const document = template("great-room");
    const y = document.room.height - 0.012;
    const added = addRun(document, { product: document.runs[0].product, start: [-1, y, 0.5], end: [1, y, 0.5], normal: [0, -1, 0] });
    const { store, tools, drag } = studio(added.document);
    store.select({ kind: "run", id: added.id });
    return { store, tools, drag, id: added.id, y, room: document.room, run: () => store.document.runs.find((item) => item.id === added.id)! };
  }

  it("goes where the arrow keys point", () => {
    const { tools, run, y } = drawn();
    tools.nudge(1, 0);
    tools.nudge(0, 1, feet(1));
    const { start, end } = run();
    [start, end].forEach((point, i) => {
      expect(point[0]).toBeCloseTo([-1, 1][i] + inches(1), 9);
      expect(point[1]).toBeCloseTo(y, 9);
      expect(point[2]).toBeCloseTo(0.5 - feet(1), 9);
    });
  });

  it("stays with its edge when it is on one", () => {
    const { store, tools } = drawn();
    const attached = store.document.runs.find((item) => item.slotId)!;
    store.select({ kind: "run", id: attached.id });
    const before = store.document;
    tools.nudge(1, 0);
    expect(store.document).toBe(before);
  });

  it("stops at the wall when it is dragged", () => {
    const { drag, id, run, room } = drawn();
    drag(id, [0, 0, 0.5], [0.4, 0, 1]);
    expect(run().start[0]).toBeCloseTo(-0.6);
    expect(run().start[2]).toBeCloseTo(1);
    drag(id, [0, 0, 1], [99, 0, 1]);
    expect(run().end[0]).toBeLessThan(room.width / 2);
    expect(run().end[0] - run().start[0]).toBeCloseTo(2, 9);
  });
});

describe("a held arrow key", () => {
  it.each(["element", "fixture", "run"] as const)("is one step to undo for a selected %s", (kind) => {
    const room = template("great-room");
    const y = room.room.height - 0.012;
    const { document, id: drawn } = addRun(room, { product: room.runs[0].product, start: [-1, y, 0.5], end: [1, y, 0.5], normal: [0, -1, 0] });
    const { store, tools } = studio(document);
    store.select({ kind, id: { element: "shelves-left", fixture: document.fixtures[0].id, run: drawn }[kind] });
    /** Repeats the key like a keyboard does, then lets go. */
    const hold = (right: number, times: number) => {
      for (let i = 0; i < times; i += 1) tools.nudge(right, 0);
      store.settle();
      return store.document;
    };
    const moved = hold(1, 12);
    expect(hold(-1, 5)).not.toEqual(moved);
    store.undo();
    expect(store.document).toEqual(moved);
    store.undo();
    expect(store.document).toEqual(document);
    expect(store.getState().canUndo).toBe(false);
  });
});

describe("dragging a piece", () => {
  it("takes along what stands on it, in one undo step", () => {
    const { store, named, select, drag } = studio(template("great-room"));
    const before = store.document;
    const [table, bowl, sofa] = [named("Coffee table"), named("Bowl"), named("Sofa, left")];
    select(table.id);
    drag(table.id, [0, 0, 0.4], [0.5, 0, 1]);
    const shift = [named("Coffee table").x - table.x, named("Coffee table").z - table.z];
    expect(Math.hypot(...shift)).toBeGreaterThan(0.5);
    expect(named("Bowl").x).toBeCloseTo(bowl.x + shift[0], 9);
    expect(named("Bowl").z).toBeCloseTo(bowl.z + shift[1], 9);
    expect(named("Sofa, left")).toBe(sofa);
    store.undo();
    expect(store.document.elements).toEqual(before.elements);
    expect(store.getState().canUndo).toBe(false);
  });

  it("turns what stands on it around its middle", () => {
    const { named, select, drag } = studio(template("great-room"));
    const [table, bowl] = [named("Coffee table"), named("Bowl")];
    select(table.id);
    // The handle starts in front of the table, on its south side, and goes round to the east.
    drag(table.id, [table.x, 0, table.z + 1], [table.x + 1, 0, table.z], "turn");
    expect(named("Coffee table").rotation).toBe(90);
    // South of the middle becomes east of it, and east becomes north.
    expect(named("Bowl").x).toBeCloseTo(table.x + (bowl.z - table.z));
    expect(named("Bowl").z).toBeCloseTo(table.z - (bowl.x - table.x));
    expect(named("Bowl").rotation).toBe((bowl.rotation + 90) % 360);
  });
});
