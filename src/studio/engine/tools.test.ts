import { describe, expect, it, vi } from "vitest";
import { studioCatalog } from "../catalog";
import { extentOf, lineOf, rowOf } from "../catalog/bodies";
import { isHangingLine } from "../catalog/forms";
import { chosenVersion } from "../catalog/resolve";
import { assembleLights, LayerTable } from "../light/assemble";
import { addElement, addFixtures, addRun, defaultChoice } from "../model/operations";
import { elementSize } from "../model/placement";
import { StudioStore } from "../model/store";
import { TEMPLATES } from "../model/templates";
import type { Element, Fixture, LinearRun, StudioDocument, Vec3 } from "../model/types";
import { feet, inches } from "../model/units";
import { buildScene } from "../scene/build";
import { getElementDefinition } from "../scene/elements";
import { ceilingHeightAt, elementFrame, wallFrame, wallLength } from "../scene/frames";
import type { OverlayItem } from "./overlay";
import { pickSurface, type Pickable } from "./picking";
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
    const [table, tray, sofa] = [named("Coffee table"), named("Tray"), named("Sofa, left")];
    select(table.id);
    drag(table.id, [0, 0, 0.4], [0.5, 0, 1]);
    const shift = [named("Coffee table").x - table.x, named("Coffee table").z - table.z];
    expect(Math.hypot(...shift)).toBeGreaterThan(0.5);
    expect(named("Tray").x).toBeCloseTo(tray.x + shift[0], 9);
    expect(named("Tray").z).toBeCloseTo(tray.z + shift[1], 9);
    expect(named("Sofa, left")).toBe(sofa);
    store.undo();
    expect(store.document.elements).toEqual(before.elements);
    expect(store.getState().canUndo).toBe(false);
  });

  it("turns what stands on it around its middle", () => {
    const { named, select, drag } = studio(template("great-room"));
    const [table, tray] = [named("Coffee table"), named("Tray")];
    select(table.id);
    // The handle starts in front of the table, on its south side, and goes round to the east.
    drag(table.id, [table.x, 0, table.z + 1], [table.x + 1, 0, table.z], "turn");
    expect(named("Coffee table").rotation).toBe(90);
    // South of the middle becomes east of it, and east becomes north.
    expect(named("Tray").x).toBeCloseTo(table.x + (tray.z - table.z));
    expect(named("Tray").z).toBeCloseTo(table.z - (tray.x - table.x));
    expect(named("Tray").rotation).toBe((tray.rotation + 90) % 360);
  });
});

/** The tools in front of a room as it is built, seen from `eye` on a page of 1200 by 750. Things are pointed at by where they are in the room. */
function inside(document: StudioDocument, eye: Vec3, target: Vec3) {
  const [width, height, focal] = [1200, 750, 800];
  const above = eye[1] > document.room.height;
  const unit = (v: Vec3) => v.map((value) => value / Math.hypot(...v)) as Vec3;
  const along = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const ahead = unit(target.map((value, i) => value - eye[i]) as Vec3);
  const right = unit([-ahead[2], 0, ahead[0]]);
  const up: Vec3 = [right[1] * ahead[2] - right[2] * ahead[1], right[2] * ahead[0] - right[0] * ahead[2], right[0] * ahead[1] - right[1] * ahead[0]];
  const store = new StudioStore(document);
  // What was built after a change counts as visible until the next picture.
  const picture = { late: false };
  let drawn: OverlayItem[] = [];
  let built: { from: StudioDocument; meshes: Pickable[] } | null = null;
  const meshes = () => {
    if (built?.from !== store.document) {
      const scene = buildScene(store.document);
      built = { from: store.document, meshes: scene.meshes.map((mesh) => ({ ...mesh, visible: (picture.late && mesh.owner.kind === "element") || !(above && mesh.hideBehind === "ceiling") }) as unknown as Pickable) };
    }
    return built.meshes;
  };
  const project = (point: Vec3) => {
    const d = point.map((value, i) => value - eye[i]) as Vec3;
    const depth = along(d, ahead);
    return depth < 0.02 ? null : { x: width / 2 + (along(d, right) / depth) * focal, y: height / 2 - (along(d, up) / depth) * focal, scale: focal / depth };
  };
  const ray = (x: number, y: number) => {
    const [a, b] = [(x - width / 2) / focal, (height / 2 - y) / focal];
    return { origin: eye, direction: unit(ahead.map((value, i) => value + right[i] * a + up[i] * b) as Vec3) };
  };
  const pick = (x: number, y: number, accept?: (mesh: Pickable) => boolean) => {
    const { origin, direction } = ray(x, y);
    return pickSurface(accept ? meshes().filter(accept) : meshes(), origin, direction);
  };
  const listeners = new Map<string, (event: object) => void>();
  const canvas = {
    parentElement: { addEventListener: (name: string, listener: (event: object) => void) => listeners.set(name, listener), setPointerCapture: () => {}, hasPointerCapture: () => false },
    dataset: {},
    style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
  };
  const engine = {
    canvas,
    rig: { mode: "orbit", pose: () => ({ position: eye, target }), setEnabled: () => {} },
    get pickables() {
      return meshes();
    },
    meshesOf: (id: string) => meshes().filter(({ owner }) => owner.id === id),
    get plan() {
      return assembleLights(store.document, buildScene(store.document), catalog, new LayerTable());
    },
    isOutside: above,
    setOverlay: (items: OverlayItem[]) => (drawn = items),
    pickLight: () => null,
    project,
    ray,
    pick,
  };
  const tools = new StudioTools(engine as unknown as StudioEngine, store, () => catalog);
  const send = (name: string, { x, y }: { x: number; y: number }, marker?: string) =>
    listeners.get(name)!({ button: 0, buttons: 0, isPrimary: true, pointerId: 1, pointerType: "mouse", clientX: x, clientY: y, target: marker ? { dataset: { marker } } : canvas });
  const page = (point: Vec3, aside = 0) => {
    const { x, y } = project(point)!;
    return { x: x + aside, y };
  };
  return {
    store,
    tools,
    plan: () => engine.plan,
    rig: engine.rig,
    picture,
    /** The circles that are drawn over the picture now. */
    circles: () => drawn.filter((item) => item.kind === "ring"),
    /** And the closed lines. */
    outlines: () => drawn.filter((item) => item.kind === "line" && item.closed).map((item) => (item as Extract<OverlayItem, { kind: "line" }>).points),
    /** Moves the pointer there without pressing, and waits for the next picture. */
    point(at: Vec3) {
      vi.stubGlobal("requestAnimationFrame", (draw: (time: number) => void) => (draw(0), 0));
      send("pointermove", page(at));
      vi.unstubAllGlobals();
    },
    /** `aside` is in pixels. */
    click(point: Vec3, aside = 0) {
      const at = page(point, aside);
      send("pointerdown", at);
      send("pointerup", at);
      return store.document.elements.find(({ id }) => id === store.getState().selection?.id);
    },
    drag(from: Vec3, to: Vec3, aside = 0, marker?: string) {
      const [a, b] = [page(from, aside), page(to, aside)];
      send("pointerdown", a, marker);
      for (const part of [0.3, 0.7, 1]) send("pointermove", { x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part });
      send("pointerup", b);
    },
    /** Takes a device from the Furnish panel. */
    take(kind: string) {
      const { mount, label, defaultElevation } = getElementDefinition(kind)!;
      const blank = { wall: null, along: 0, x: 0, z: 0, rotation: 0, params: {}, finishes: {} };
      tools.setTool({ kind: "element", mount, element: { ...blank, kind, name: label, elevation: defaultElevation ?? 0, ...(mount === "ceiling" ? { ceiling: true } : {}) } });
    },
  };
}

const device = (kind: string, place: Partial<Element>): Omit<Element, "id"> => ({ kind, name: kind, wall: null, along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params: {}, finishes: {}, ...place });

describe("devices on the walls", () => {
  const middleOf = ({ elevation, ...rest }: Element, document: StudioDocument) => elevation + elementSize({ elevation, ...rest }, document.room).height / 2;

  it("go up at their usual height when the click is about there, and else where the click is", () => {
    const { store, take, click } = inside(template("empty"), [0, 1.5, 1.8], [0, 1.2, -2.4]);
    const wall = -store.document.room.depth / 2;
    take("keypad");
    const keypad = click([0.31, 1.33, wall])!;
    expect(keypad).toMatchObject({ kind: "keypad", wall: "north", params: { offset: 0 } });
    expect(middleOf(keypad, store.document)).toBeCloseTo(inches(48), 6);
    expect(keypad.along).toBeCloseTo(0.31, 1);
    take("outlet");
    // Over a counter, far above where outlets usually are.
    expect(middleOf(click([-0.6, 1.1, wall])!, store.document) / inches(1)).toBeCloseTo(43, 6);
  });

  it("sit on a backsplash and on a panel, and back on the wall beside them", () => {
    const kitchen = template("kitchen");
    const { store, tools, take, click } = inside(kitchen, [-0.2, 1.5, 1.6], [-0.6, 1.1, -2.9]);
    take("outlet");
    const outlet = click([0.5, 1.12, -kitchen.room.depth / 2 + 0.012])!;
    expect(outlet).toMatchObject({ kind: "outlet", wall: "north" });
    expect(outlet.params.offset).toBeCloseTo(0.012, 3);

    // Along the wall with the arrow keys, past the end of the kitchen.
    for (let i = 0; i < 4; i += 1) tools.nudge(12, 0);
    const moved = store.document.elements.find(({ id }) => id === outlet.id)!;
    expect(moved.along).toBeCloseTo(outlet.along + feet(4), 6);
    expect(moved.params.offset).toBe(0);
  });

  it("can be picked and dragged from across the room, a few pixels off too", () => {
    const base = template("empty");
    const place = { wall: "north" as const, along: 0.8, elevation: 1.16 };
    const { document, id } = addElement(base, device("keypad", place));
    const { store, click, drag } = inside(document, [-1.4, 1.5, 2.1], [0, 1.2, -2.4]);
    const { origin } = elementFrame(base.room, { ...device("keypad", place), id });
    const middle: Vec3 = [origin[0], origin[1] + inches(2.25), origin[2]];
    expect(click(middle)?.id).toBe(id);
    expect(click(middle, 60)?.id).toBeUndefined();
    // The plate is about 11 pixels wide from here.
    expect(click(middle, 9)?.id).toBe(id);
    drag(middle, [middle[0] + 0.5, middle[1], middle[2]], 9);
    expect(store.document.elements.find((item) => item.id === id)!.along).toBeCloseTo(1.3, 1);
  });

  it("can't be picked through what stands in front of them", () => {
    const { document, id } = addElement(template("great-room"), device("outlet", { wall: "north", along: 2.6, elevation: 0.3 }));
    const { click } = inside(document, [2.6, 1.5, 2], [2.6, 0.6, -3.4]);
    const { origin } = wallFrame(document.room, "north", 2.6);
    // Behind the bookcase.
    expect(click([origin[0], 0.36, origin[2]])?.id).toBe("shelves-right");
    expect(click([origin[0], 0.36, origin[2]])?.id).not.toBe(id);
  });
});

describe("lights that hang, that are on a wall and that are in the floor", () => {
  const table: Omit<Element, "id"> = { kind: "table", name: "Table", wall: null, along: 0, x: 0.4, z: -0.4, rotation: 0, elevation: 0, params: { width: 2, depth: 1, height: 0.75 }, finishes: {} };
  const laid = () => addElement(template("empty"), table).document;
  const edgeOf = ({ position, drop, product }: Fixture) => position[1] - drop - extentOf(chosenVersion(catalog, product)!).below;
  const start = (document: StudioDocument, eye: Vec3, target: Vec3) => {
    const view = inside(document, eye, target);
    return {
      ...view,
      /** Takes a light from the Lights panel and clicks somewhere; the light that is there then. */
      place(id: string, at: Vec3): Fixture | undefined {
        const before = view.store.document.fixtures.length;
        view.tools.setTool({ kind: "fixture", product: defaultChoice(catalog.get(id)!) });
        view.click(at);
        view.tools.setTool({ kind: "select" });
        return view.store.document.fixtures[before];
      },
    };
  };

  it("puts a pendant over the table that is pointed at, from in the room and from above", () => {
    for (const eye of [[0, 1.5, 2], [2, 7, 4.5]] as Vec3[]) {
      const { store, place } = start(laid(), eye, [0.4, 0.7, -0.4]);
      const pendant = place("generic-pendant-cylinder", [0.5, 0.75, -0.3])!;
      expect(pendant).toMatchObject({ mount: "pendant", normal: [0, -1, 0] });
      expect(pendant.position[0]).toBeCloseTo(0.5, 1);
      expect(pendant.position[1]).toBeCloseTo(store.document.room.height, 6);
      expect(pendant.position[2]).toBeCloseTo(-0.3, 1);
      expect(edgeOf(pendant)).toBeCloseTo(1.65, 1);
    }
  });

  it("puts one over the side of a table too, but not over a wall", () => {
    const island = { ...table, kind: "island", params: { width: 2, depth: 1, styled: 0 } };
    const { place } = start(addElement(template("empty"), island).document, [0.4, 1.5, 2.3], [0.4, 0.9, -0.4]);
    const pendant = place("generic-pendant-cylinder", [0.5, 0.5, 0.05])!;
    expect(pendant.position[0]).toBeCloseTo(0.5, 1);
    expect(pendant.position[2]).toBeCloseTo(0.1, 1);
    expect(place("generic-pendant-cylinder", [1.2, 1.6, -template("empty").room.depth / 2])).toBeUndefined();
  });

  describe("as a line on cables", () => {
    const family = catalog.families.find(({ options }) => options.some(isHangingLine))!;
    const look = { family, option: family.options.find(isHangingLine)! };
    const edge = ({ start: [, y] }: LinearRun) => y - lineOf(look).before;
    /** Clicks on a few places with the line in hand, then takes the arrow again. */
    const draw = (eye: Vec3, target: Vec3, places: Vec3[]) => {
      const view = inside(laid(), eye, target);
      const before = view.store.document.runs.length;
      view.tools.setTool({ kind: "run", product: defaultChoice(family, look.option) });
      for (const place of places) view.click(place);
      view.tools.setTool({ kind: "select" });
      return { ...view, run: () => view.store.document.runs[before] as LinearRun | undefined };
    };

    it("is drawn with two clicks on the table, or on the ceiling, along the middle of the table", () => {
      const { height } = template("empty").room;
      const from: Vec3 = [0.4, 1.5, 2.3];
      const clicks: Array<[Vec3, Vec3, Vec3[]]> = [
        [from, [0.4, 0.9, -0.4], [[-0.3, 0.75, -0.35], [1.08, 0.75, -0.48]]],
        [[2, 7, 4.5], [0.4, 0.7, -0.4], [[-0.3, 0.75, -0.35], [1.08, 0.75, -0.48]]],
        [[0.4, 1.2, 2.3], [0.4, 2, -0.4], [[-0.3, height, -0.35], [1.08, height, -0.48]]],
      ];
      for (const [eye, target, places] of clicks) {
        const run = draw(eye, target, places).run()!;
        expect(run, `from ${eye}`).toMatchObject({ slotId: null, normal: [0, -1, 0] });
        for (const end of [run.start, run.end]) expect(end[2], `from ${eye}`).toBeCloseTo(-0.4, 6);
        // As far past the middle as it began before it.
        expect(run.start[0] + run.end[0], `from ${eye}`).toBeCloseTo(0.8, 6);
        expect(Math.abs(run.end[0] - run.start[0])).toBeCloseTo(1.4, 1);
        expect(edge(run)).toBeCloseTo(1.65, 1);
      }
    });

    it("is moved, raised and stretched, and stays in the room", () => {
      const { store, drag, run } = draw([0.4, 1.5, 2.3], [0.4, 1.4, -0.4], [[-0.3, 0.75, -0.4], [1.1, 0.75, -0.4]]);
      const drawn = run()!;
      store.select({ kind: "run", id: drawn.id });
      const pull = (to: number) => {
        const { start, end } = run()!;
        const middle = (start[0] + end[0]) / 2;
        drag([middle, edge(run()!) - 0.12, start[2]], [middle, to - 0.12, start[2]], 0, "height");
        return edge(run()!);
      };
      expect(pull(1.4)).toBeCloseTo(1.4, 1);
      expect(pull(0.3)).toBeGreaterThan(0.75);
      const high = pull(2.6);
      expect(high).toBeGreaterThan(2.3);
      expect(high).toBeLessThan(store.document.room.height - 0.05);
      expect(run()!.start[1]).toBe(run()!.end[1]);
      pull(1.5);
      const right = drawn.start[0] < drawn.end[0] ? "end" : "start";
      const other = right === "end" ? "start" : "end";
      const fixed = run()![other];
      drag(run()![right], [9, run()![right][1], -0.4], 0, right);
      expect(run()![right][0]).toBeLessThan(store.document.room.width / 2);
      expect(run()![right][0]).toBeGreaterThan(store.document.room.width / 2 - 0.1);
      expect(run()![other]).toEqual(fixed);
    });
  });

  it("sets the height of a pendant by its handle, between the ceiling and the table", () => {
    const { store, place, drag } = start(laid(), [0.4, 1.5, 2.3], [0.4, 1.4, -0.4]);
    const { id, position } = place("generic-pendant-globe", [0.4, 0.75, -0.4])!;
    store.select({ kind: "fixture", id });
    const now = () => store.document.fixtures.find((item) => item.id === id)!;
    const pull = (to: number) => drag([position[0], edgeOf(now()) - 0.12, position[2]], [position[0], to - 0.12, position[2]], 0, "height");
    pull(1.4);
    expect(edgeOf(now())).toBeCloseTo(1.4, 1);
    pull(0.3);
    expect(edgeOf(now())).toBeGreaterThan(0.75);
    pull(2.6);
    expect(edgeOf(now())).toBeLessThan(store.document.room.height);
    expect(edgeOf(now())).toBeGreaterThan(2.1);
    expect(now().position).toEqual(position);
  });

  it("shows a ring that hangs upright as it hangs, before it is placed and when it is selected", () => {
    const family = catalog.families.find(({ options }) => options.some(({ form }) => form === "pendant-loop"))!;
    const { store, tools, place, circles, point } = start(laid(), [0.4, 1.5, 2.3], [0.4, 1.4, -0.4]);
    const at: Vec3 = [0.4, 0.75, -0.4];
    tools.setTool({ kind: "fixture", product: defaultChoice(family) });
    point(at);
    const upright = () => circles().filter(({ normal }) => Math.abs(normal[1]) < 1e-6);
    const [before] = upright();
    const loop = place(family.id, at)!;
    store.select({ kind: "fixture", id: loop.id });
    tools.refresh();
    const [after] = upright();
    // Over the table, along it, so its flat side is seen from where people sit.
    for (const { center, normal, radius } of [before, after]) {
      expect(center[0]).toBeCloseTo(0.4, 1);
      expect(center[1] - radius).toBeCloseTo(edgeOf(loop), 1);
      expect(Math.abs(normal[2])).toBeCloseTo(1, 6);
    }
    expect(after.radius - before.radius).toBeCloseTo(0.02, 6);
  });

  it("outlines a light with several cells as long as it is, before it is placed and when it is selected", () => {
    const family = catalog.families.find(({ options, row }) => row && options[0].form === "downlight")!;
    const { length, width } = rowOf({ family, option: family.options[0] })!;
    const { store, tools, place, outlines, point } = start(template("empty"), [0, 1.2, 1.5], [0, 2.7, 0]);
    const at: Vec3 = [0.3, store.document.room.height, -0.5];
    tools.setTool({ kind: "fixture", product: defaultChoice(family) });
    point(at);
    const [before] = outlines();
    const light = place(family.id, at)!;
    store.select({ kind: "fixture", id: light.id });
    tools.refresh();
    const [after] = outlines();
    for (const corners of [before, after]) {
      const sides = corners.map((corner, i) => Math.hypot(...corner.map((value, axis) => corners[(i + 1) % 4][axis] - value))).sort((a, b) => a - b);
      [width, width, length, length].forEach((side, i) => expect(sides[i]).toBeCloseTo(side + 0.04, 6));
      const middle = [0, 1, 2].map((axis) => corners.reduce((sum, corner) => sum + corner[axis], 0) / 4);
      expect(Math.hypot(middle[0] - light.position[0], middle[2] - light.position[2])).toBeLessThan(0.001);
    }
    // Its long side lies along the wall that it faces.
    const [a, b] = after;
    expect(Math.abs(b[0] - a[0])).toBeCloseTo(light.heading % 180 === 0 ? length + 0.04 : 0, 6);
  });

  it("aims a cylinder on a wall at what is pointed at", () => {
    const swings = catalog.families.flatMap((family) => family.options.filter(({ form, aims }) => form === "wall-cylinder" && aims).map((option) => defaultChoice(family, option)))[0] ?? defaultChoice(catalog.get("generic-wall-cylinder")!);
    const base = template("empty");
    const back = -base.room.depth / 2;
    const { document, ids } = addFixtures(base, [{ product: swings, mount: "wall", position: [0, 2, back], normal: [0, 0, 1] }]);
    const { store, drag, plan } = start(document, [0, 1.5, 2.3], [0, 1, -2.4]);
    store.select({ kind: "fixture", id: ids[0] });
    const [before] = plan().fixtures;
    const target: Vec3 = [0.3, 0, back + 0.5];
    drag([0, 1.2, back + 0.05], target, 0, "aim");
    const [{ axis, position }] = plan().fixtures;
    const toTarget = target.map((value, i) => value - before.position[i]) as Vec3;
    const angle = (Math.acos(axis.reduce((sum, value, i) => sum + value * toTarget[i], 0) / Math.hypot(...toTarget)) * 180) / Math.PI;
    expect(angle).toBeLessThan(4);
    expect(position[2]).toBeGreaterThan(back);
  });

  it("puts lights into the floor, but not into a table, and step lights low on a wall", () => {
    const { store, place } = start(laid(), [0, 1.5, 2.3], [0, 0.6, -2]);
    expect(place("generic-in-ground", [-1, 0, 0.6])).toMatchObject({ mount: "floor", inFloor: true });
    expect(place("generic-in-ground", [0.4, 0.75, -0.4])).toBeUndefined();
    const step = place("generic-step", [-1.2, 1.2, -store.document.room.depth / 2])!;
    expect(step.position[1]).toBeCloseTo(0.3, 2);
  });
});

describe("what a beam meets first", () => {
  const table = { kind: "table", name: "Table", wall: null, along: 0, x: 0.4, z: -0.4, rotation: 0, elevation: 0, params: { height: 0.75 }, finishes: {} };
  const { document, id } = addElement(template("empty"), table);

  it("is the table below it, and beside that the floor", () => {
    const { tools } = inside(document, [0.4, 1.5, 2.3], [0.4, 1, -0.4]);
    const onTable = tools.beamHit([0.4, 1.7, -0.4], [0, -1, 0])!;
    expect(onTable.owner).toEqual({ kind: "element", id });
    expect(onTable.point[1]).toBeCloseTo(0.75, 3);
    const beside = tools.beamHit([1.9, 1.7, 1.2], [0, -1, 0])!;
    expect(beside.owner).toEqual({ kind: "surface", id: "floor" });
    expect(beside.point[1]).toBeCloseTo(0, 3);
  });

  it("is the same from above, where the ceiling is out of sight", () => {
    const { tools } = inside(document, [0.1, 9, 0.2], [0, 0, 0]);
    const up = tools.beamHit([1.9, 1, 1.2], [0, 1, 0])!;
    expect(up.owner).toEqual({ kind: "surface", id: "ceiling" });
    expect(up.point[1]).toBeCloseTo(document.room.height, 3);
  });
});

describe("devices on the ceiling", () => {
  it("hang where the ceiling is clicked, in line with the lights there", () => {
    const room = template("great-room");
    const { store, take, click } = inside(room, [0, 1.2, 3], [0, 2.4, -1]);
    const light = room.fixtures.find(({ mount, position }) => mount === "ceiling" && position[2] < 0 && Math.abs(position[0]) > 1)!;
    take("speaker-ceiling");
    const speaker = click([0.55, ceilingHeightAt(room.room, 0.55, light.position[2]), light.position[2] + 0.03])!;
    expect(speaker).toMatchObject({ kind: "speaker-ceiling", wall: null, ceiling: true });
    expect(speaker.z).toBeCloseTo(light.position[2], 6);
    expect(elementFrame(store.document.room, speaker).origin[1]).toBeCloseTo(ceilingHeightAt(room.room, speaker.x, speaker.z), 6);
    // The floor and the walls are no place for it.
    take("speaker-ceiling");
    const before = store.document.elements.length;
    click([0.4, 0, 0.8]);
    expect(store.document.elements).toHaveLength(before);
  });

  it("can be put up, picked and moved from above, where the ceiling is out of sight", () => {
    const base = template("empty");
    const { store, take, click, drag, rig } = inside(base, [1.5, 7, 4.5], [0, 0.4, 0]);
    const y = base.room.height;
    take("smoke-detector");
    const placed = click([-0.7, y, 0.6])!;
    expect(placed).toMatchObject({ kind: "smoke-detector", ceiling: true });
    expect(placed.x).toBeCloseTo(-0.7, 1);
    drag([placed.x, y, placed.z], [0.9, y, -0.5]);
    const moved = store.document.elements.find(({ id }) => id === placed.id)!;
    expect(moved.x).toBeCloseTo(0.9, 1);
    expect(moved.z).toBeCloseTo(-0.5, 1);
    // Nobody picks what they can't see. The plan shows it.
    store.select(null);
    expect(click([moved.x, y, moved.z])).toBeUndefined();
    rig.mode = "plan";
    expect(click([moved.x, y, moved.z])?.id).toBe(placed.id);
  });

  it("can be dragged on the plan right after an arrow key, before the next picture", () => {
    const base = template("empty");
    const { document, id } = addElement(base, device("air-diffuser", { ceiling: true, x: 0.3, z: -0.4 }));
    const { store, tools, drag, rig, picture } = inside(document, [0.1, 9, 0.2], [0, 0, 0]);
    const found = () => store.document.elements.find((item) => item.id === id)!;
    rig.mode = "plan";
    store.select({ kind: "element", id });
    picture.late = true;
    tools.nudge(1, 0);
    const { x, z } = found();
    expect(Math.hypot(x - 0.3, z + 0.4)).toBeCloseTo(inches(1), 6);
    drag([x + 0.2, base.room.height, z], [x + 0.9, base.room.height, z + 0.6]);
    expect(found().x).toBeCloseTo(x + 0.7, 1);
    expect(found().z).toBeCloseTo(z + 0.6, 1);
  });

  it("slide along it, follow the arrow keys and turn with their handle", () => {
    const base = template("empty");
    const { document, id } = addElement(base, device("air-diffuser", { ceiling: true, x: 0.3, z: -0.4 }));
    const { store, tools, click, drag } = inside(document, [0.2, 1.1, 2.2], [0, 2.4, -1]);
    const found = () => store.document.elements.find((item) => item.id === id)!;
    const y = base.room.height - 0.004;
    // On the bar between its two slots.
    expect(click([0.3, y, -0.4])?.id).toBe(id);
    drag([0.3, y, -0.4], [1.1, y, -1.2]);
    expect(found().x).toBeCloseTo(1.1, 1);
    expect(found().z).toBeCloseTo(-1.2, 1);
    expect(found().elevation).toBe(0);
    const { x, z } = found();
    tools.nudge(2, 0);
    expect(Math.hypot(found().x - x, found().z - z)).toBeCloseTo(inches(2), 6);
    const [cx, cz] = [found().x, found().z];
    drag([cx, y, cz + 0.4], [cx - 0.4, y, cz], 0, "turn");
    expect(found().rotation).toBe(270);
    expect([found().x, found().z]).toEqual([cx, cz]);
  });
});
