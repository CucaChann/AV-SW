import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog } from "../catalog/types";
import { HOUSES } from "../plan/testing/houses";
import type { FloorPlan } from "../plan/types";
import { shellOf } from "../scene/shell";
import { startFromPlan } from "./fromPlan";
import { parseStudioDocument, TEXT_LENGTH } from "./schema";
import { addFixtures, defaultChoice } from "./operations";
import { TEMPLATES } from "./templates";
import type { CeilingSpec, Element, Fixture, StudioDocument, Vec3 } from "./types";

const template = (id: string) => TEMPLATES.find((item) => item.id === id)!.build(createCatalog(GENERIC_FAMILIES));
/** The room as it comes back from a file. */
const reopened = (room: StudioDocument) => parseStudioDocument(JSON.parse(JSON.stringify(room)));

describe("rooms with more in them than usual", () => {
  const room = template("great-room");
  const long = (length: number) => "x".repeat(length);

  it("opens with an over-long note, cut to what fits", () => {
    const [fixture, ...fixtures] = room.fixtures;
    const [run, ...runs] = room.runs;
    const note = `${long(TEXT_LENGTH - 5)} end, and more than that`;
    const opened = reopened({ ...room, fixtures: [{ ...fixture, notes: note }, ...fixtures], runs: [{ ...run, notes: note }, ...runs] });
    expect(opened.fixtures[0].notes).toBe(note.slice(0, TEXT_LENGTH));
    expect(opened.runs[0].notes).toBe(note.slice(0, TEXT_LENGTH));
    expect({ ...opened, fixtures: opened.fixtures.slice(1), runs: opened.runs.slice(1) }).toEqual({ ...room, fixtures, runs });
  });

  it("opens with long names of any kind", () => {
    const named = <T extends { name: string }>(items: T[], name: string) => items.map((item, i) => (i === 0 ? { ...item, name } : item));
    const withNames = (name: string): StudioDocument => ({
      ...room,
      name,
      elements: named(room.elements, name),
      zones: named(room.zones, name),
      scenes: named(room.scenes, name),
      views: named(room.views!, name),
    });
    expect(reopened(withNames(long(TEXT_LENGTH)))).toEqual(withNames(long(TEXT_LENGTH)));
    expect(reopened(withNames(long(TEXT_LENGTH + 1)))).toEqual(withNames(long(TEXT_LENGTH)));
  });

  it("doesn't cut a character in two", () => {
    expect(reopened({ ...room, name: `${long(TEXT_LENGTH - 1)}\u{1F4A1}` }).name).toBe(long(TEXT_LENGTH - 1));
  });

  it("opens with a larger IES file than can be loaded now", () => {
    const ies = [{ id: "ies-1", name: "fine.ies", text: long(2_305_914) }];
    expect(reopened({ ...room, ies }).ies).toEqual(ies);
  });

  it("opens with many saved views", () => {
    const views = Array.from({ length: 150 }, (_, i) => ({ ...room.views![0], id: `v-${i}` }));
    expect(reopened({ ...room, views }).views).toEqual(views);
  });
});

describe("things on the ceiling", () => {
  const room = template("empty");
  const piece = (kind: string, place: Partial<Element>): Element => ({ id: kind, kind, name: kind, wall: null, along: 0, x: 0.5, z: -0.5, rotation: 90, elevation: 0, params: {}, finishes: {}, ...place });

  it("are still there when the room is opened again", () => {
    const elements = [piece("speaker-ceiling", { ceiling: true, params: { cone: 8 }, finishes: { plate: "metal-black" } }), piece("keypad", { wall: "north" }), piece("rug", {})];
    expect(reopened({ ...room, elements }).elements).toEqual(elements);
  });

  it("go back up there when an older version has lost the mark, and stay on a wall when both are given", () => {
    const [speaker, keypad, rug] = reopened({ ...room, elements: [piece("speaker-ceiling", {}), piece("keypad", { wall: "east", ceiling: true }), piece("rug", { ceiling: false })] }).elements;
    expect(speaker.ceiling).toBe(true);
    expect(keypad).toMatchObject({ wall: "east" });
    expect("ceiling" in keypad).toBe(false);
    expect("ceiling" in rug).toBe(false);
    expect(() => reopened({ ...room, elements: [{ ...piece("speaker-ceiling", {}), ceiling: "yes" } as unknown as Element] })).toThrow(/elements.0.ceiling/);
  });
});

describe("lights that came later", () => {
  const room = template("empty");
  const [zone] = room.zones;
  const fixture = (extra: Partial<Fixture>): Fixture => {
    const { document } = addFixtures({ ...room, fixtures: [] }, [{ product: defaultChoice(GENERIC_FAMILIES[0]), mount: "floor", position: [0, 0, 0], normal: [0, 1, 0], zoneId: zone.id }]);
    return { ...document.fixtures[0], ...extra };
  };

  it("keep the light around a lamp and their place in the floor", () => {
    const plain = fixture({});
    const fixtures = [
      plain,
      fixture({ id: "f2", inFloor: true }),
      fixture({ id: "f3", product: { ...plain.product, holder: { familyId: "generic-table-lamp", finish: "Brass" } } }),
    ];
    expect(reopened({ ...room, fixtures }).fixtures).toEqual(fixtures);
  });

  it("open as they were when the file knows nothing of either", () => {
    const [opened] = reopened({ ...room, fixtures: [fixture({})] }).fixtures;
    expect("inFloor" in opened).toBe(false);
    expect("holder" in opened.product).toBe(false);
  });
});

describe("rooms with impossible sizes", () => {
  const room = template("empty");
  const under = (ceiling: CeilingSpec) => ({ ...room, room: { ...room.room, ceiling } });
  const tray = { type: "tray", border: 0.6, rise: 0.3, trough: 0.1, lip: 0.05 } as const;
  const floating = { type: "floating", gap: 0.15, drop: 0.15 } as const;

  it("refuses a ceiling that would fill the memory", () => {
    expect(reopened(under(tray)).room.ceiling).toEqual(tray);
    expect(reopened(under(floating)).room.ceiling).toEqual(floating);
    for (const size of ["border", "rise", "trough", "lip"]) {
      expect(() => reopened(under({ ...tray, [size]: 100 })), size).toThrow(`The first problem is at "room.ceiling.${size}".`);
    }
    for (const size of ["gap", "drop"]) {
      expect(() => reopened(under({ ...floating, [size]: 100 })), size).toThrow(`The first problem is at "room.ceiling.${size}".`);
    }
  });

  it("brings back what is far away", () => {
    const full = template("great-room");
    const [fixture] = full.fixtures;
    const [run] = full.runs;
    const [element] = full.elements;
    const far: Vec3 = [1e7, 1.5, -1e7];
    const opened = reopened({
      ...full,
      fixtures: [{ ...fixture, position: far, drop: 1e7 }],
      runs: [
        { ...run, slotId: null, start: [-1e7, 2, 0], end: [1e7, 2, 0], ledLength: 1e7 },
        { ...run, id: "short", slotId: null, start: [152, 2, -300], end: [150, 2, -300] },
      ],
      elements: [{ ...element, along: 1e7, x: -1e7, z: 1e7, elevation: 1e7 }],
    });
    expect(opened.fixtures[0]).toEqual({ ...fixture, position: [100, 1.5, -100], drop: 100 });
    expect(opened.runs[0]).toEqual({ ...run, slotId: null, start: [-100, 2, 0], end: [100, 2, 0], ledLength: 100 });
    // Without its length, a run could never be made longer again.
    expect(opened.runs[1]).toEqual({ ...run, id: "short", slotId: null, start: [100, 2, -100], end: [98, 2, -100] });
    expect(opened.elements[0]).toEqual({ ...element, along: 100, x: -100, z: 100, elevation: 100 });
  });
});

describe("floor plans", () => {
  const home = (name: keyof typeof HOUSES) => startFromPlan(HOUSES[name], { name, height: 2.8 });
  const flat = home("flat");
  const withPlan = (change: (plan: FloorPlan) => Partial<FloorPlan>): StudioDocument => ({ ...flat, room: { ...flat.room, plan: { ...flat.room.plan!, ...change(flat.room.plan!) } } });

  it.each(["flat", "villa", "bay"] as const)("come back as they were: the %s", (name) => {
    const document = home(name);
    const { plan } = document.room;
    const own: StudioDocument = {
      ...document,
      room: {
        ...document.room,
        finishes: { ...document.room.finishes, [`walls/${plan!.rooms[0].id}`]: "paint-sage" },
        plan: { ...plan!, rooms: plan!.rooms.map((room, i) => (i === 0 ? { ...room, use: "office" as const, height: 3.1, ceiling: { type: "tray", border: 0.6, rise: 0.3, trough: 0.1, lip: 0.05 } } : room)) },
      },
    };
    expect(reopened(own)).toEqual(own);
  });

  it("keep the picture of the drawing, but none that would be fetched from somewhere", () => {
    const underlay = { name: "home.pdf", image: "data:image/png;base64,iVBORw0KGgo=", x: 0, z: 0, width: 12, depth: 9, turn: 0 };
    expect(reopened(withPlan(() => ({ underlay }))).room.plan!.underlay).toEqual(underlay);
    for (const image of ["https://example.com/plan.png", "data:text/html;base64,AAAA", "data:image/svg+xml;base64,AAAA"]) {
      expect(reopened(withPlan(() => ({ underlay: { ...underlay, image } }))).room.plan!.underlay).toBeUndefined();
    }
  });

  it("open without the walls that lost an end, and with a room in every space", () => {
    const opened = reopened(
      withPlan(({ walls, rooms }) => ({
        walls: [...walls, { id: "loose", from: walls[0].from, to: "gone", thickness: 0.1 }, { id: "point", from: walls[0].from, to: walls[0].from, thickness: 0.1 }, walls[0]],
        rooms: rooms.slice(1),
      })),
    );
    expect(opened.room.plan!.walls).toEqual(flat.room.plan!.walls);
    expect(shellOf(opened.room).spaces).toHaveLength(HOUSES.flat.plan.rooms.length);
  });

  it("don't open when their walls enclose nothing", () => {
    expect(() => reopened(withPlan(({ walls }) => ({ walls: walls.slice(0, 2) })))).toThrow(/don't enclose a room/);
  });

  it("can be wider than one room", () => {
    const { plan, ...box } = flat.room;
    expect(() => reopened({ ...flat, elements: [], room: { ...box, width: 41 } })).toThrow('The first problem is at "room.width".');
    const far = plan!.corners.map((corner) => ({ ...corner, x: corner.x * 4 }));
    expect(reopened(withPlan(() => ({ corners: far, rooms: [] }))).room.width).toBeCloseTo(flat.room.width * 4, 6);
  });

  it("stand things on the floor whose wall is gone", () => {
    const [first, ...rest] = flat.elements;
    expect(reopened({ ...flat, elements: [{ ...first, wall: "r0/gone" }, ...rest] }).elements[0].wall).toBeNull();
  });
});
