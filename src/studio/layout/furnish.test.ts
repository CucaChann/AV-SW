import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { buildSurfaces } from "../light/surfaces";
import { isOpening, startFromPlan } from "../model/fromPlan";
import { addElement, addFixtures, standOnRugs } from "../model/operations";
import { assignRooms } from "../model/roomChange";
import { parseStudioDocument } from "../model/schema";
import { TEMPLATES } from "../model/templates";
import type { Element, StudioDocument } from "../model/types";
import { HOUSES } from "../plan/testing/houses";
import { buildScene } from "../scene/build";
import { ceilingHeightAt } from "../scene/frames";
import { roomOf } from "../scene/roomOf";
import { shellOf } from "../scene/shell";
import { furnish } from "./furnish";
import { faultsOf } from "./furnish/testing/check";
import { madeUpHome } from "./furnish/testing/homes";
import { solidsOf } from "./furnish/testing/solids";

const homes = Object.entries(HOUSES).map(([id, draft]) => [id, startFromPlan(draft, { name: id, height: 2.9 })] as const);
const home = (id: keyof typeof HOUSES) => homes.find(([name]) => name === id)![1];
const added = (before: StudioDocument, after: StudioDocument) => after.elements.slice(before.elements.length);
/** What was added to a room, by kind of element or model. */
const kindsIn = (before: StudioDocument, after: StudioDocument, name: string) => added(before, after).filter((element) => roomOf(after.room, element).name === name).map(({ kind, modelId }) => modelId ?? kind);

/** Enough of them for more than 300 rooms. */
const MADE_UP = Array.from({ length: 48 }, (_, i) => i + 1);

describe("furnishing a home", () => {
  it.each(homes)("puts everything in its place in the %s", (_, before) => {
    expect(faultsOf(before, furnish(before, { coves: true }).document)).toEqual([]);
  });

  it.each(MADE_UP)("puts everything in its place in made-up home %i", (seed) => {
    const before = madeUpHome(seed);
    expect(faultsOf(before, furnish(before, { coves: seed % 2 === 0 }).document)).toEqual([]);
  });

  it("is tried on more than 300 made-up rooms", () => {
    expect(MADE_UP.reduce((sum, seed) => sum + shellOf(madeUpHome(seed).room).spaces.length, 0)).toBeGreaterThan(300);
  });

  it("gives every room of a villa what it is for", () => {
    const before = home("villa");
    const { document, notes } = furnish(before);
    const has = (name: string, ...kinds: string[]) => expect(kindsIn(before, document, name)).toEqual(expect.arrayContaining(kinds));
    has("Great room", "fireplace", "rug", "drapery", "art");
    expect(kindsIn(before, document, "Great room").filter((kind) => kind.startsWith("sofa")).length).toBeGreaterThan(0);
    has("Kitchen", "kitchen", "island", "bar-stool-barrel");
    has("Primary bedroom", "bed", "headboard", "rug", "art", "drapery");
    has("Bedroom 2", "bed-upholstered", "nightstand-walnut", "rug");
    has("Primary bath", "vanity", "toilet", "tub");
    has("Bath 2", "vanity", "toilet");
    has("Powder", "vanity", "toilet", "art");
    has("Closet", "closet");
    has("Study", "table", "bookcase", "rug");
    has("Hall", "rug", "art");
    has("Laundry", "kitchen");
    expect(notes).toEqual([]);
  });

  it("goes by what someone said a room is for", () => {
    const before = home("villa");
    const study = shellOf(before.room).spaces.find(({ name }) => name === "Study")!;
    const said = assignRooms(before, { [study.id]: "bedroom" });
    expect(kindsIn(said, furnish(said, { rooms: [study.id] }).document, "Study")).toEqual(expect.arrayContaining(["rug"]));
    expect(kindsIn(said, furnish(said, { rooms: [study.id] }).document, "Study").some((kind) => kind.startsWith("bed"))).toBe(true);
  });

  it("furnishes a room around the devices that are in it", () => {
    const before = home("flat");
    const bedroom = shellOf(before.room).spaces.find(({ name }) => name === "Bedroom 1")!;
    const [x, z] = bedroom.middle;
    const device = { name: "Smoke detector", kind: "smoke-detector", wall: null, along: 0, x, z, elevation: 0, rotation: 0, ceiling: true, params: {}, finishes: {} };
    const fitted = addElement(before, device).document;
    const { document, notes } = furnish(fitted, { rooms: [bedroom.id], coves: true });
    expect(notes).toEqual([]);
    expect(kindsIn(fitted, document, "Bedroom 1").length).toBeGreaterThan(3);
    expect(document.elements.filter(({ kind }) => kind === "smoke-detector")).toHaveLength(1);
    expect(shellOf(document.room).spaces.find(({ id }) => id === bedroom.id)!.ceiling.type).toBe("tray");
    // With furniture in it a room is left alone.
    expect(furnish(document, { rooms: [bedroom.id] }).notes).toEqual(["Already furnished, so left as it is: Bedroom 1"]);
  });

  it("raises a ceiling together with the lights in it", () => {
    const catalog = studioCatalog();
    const before = home("villa");
    const primary = shellOf(before.room).spaces.find(({ name }) => name === "Primary bedroom")!;
    const { product } = TEMPLATES[0].build(catalog).fixtures.find(({ mount }) => mount === "ceiling")!;
    const [x, z] = primary.middle;
    const lit = addFixtures(before, [{ product, mount: "ceiling", position: [x, 2.9, z], normal: [0, -1, 0] }]).document;
    const { document } = furnish(lit, { rooms: [primary.id], coves: true });
    expect(document.fixtures[0].position[1]).toBeCloseTo(ceilingHeightAt(document.room, x, z), 6);
    expect(document.fixtures[0].position[1]).toBeGreaterThan(3);
  });

  it("gives the same result every time", () => {
    for (const [, before] of homes) expect(JSON.stringify(furnish(before))).toBe(JSON.stringify(furnish(structuredClone(before))));
  });

  it("is quick", () => {
    for (const [, before] of homes) {
      const rooms = shellOf(before.room).spaces.length;
      // Time on the processor: a clock would also count what other programs do meanwhile.
      const times = [0, 1, 2].map(() => {
        const start = process.cpuUsage();
        furnish(before);
        const { user, system } = process.cpuUsage(start);
        return (user + system) / 1000;
      });
      expect(Math.min(...times) / rooms).toBeLessThan(300);
    }
  });

  it("doesn't take too long to light", () => {
    for (const before of [home("villa"), home("manor")]) {
      const { document } = furnish(before);
      const scene = buildScene(document);
      // Light is worked out for every corner, models included, and bounces between cells.
      expect(solidsOf(document).reduce((sum, { positions }) => sum + positions.length / 3, 0)).toBeLessThan(740_000);
      expect(buildSurfaces(scene.meshes.map((mesh) => ({ ...mesh, reflectance: [0.5, 0.5, 0.5] }))).cellCount).toBeLessThan(60_000);
    }
  });

  it("makes a home that can be saved, with an id of its own for everything", () => {
    for (const [, before] of homes) {
      const { document } = furnish(before, { coves: true });
      expect(parseStudioDocument(JSON.parse(JSON.stringify(document)))).toEqual(document);
      const ids = document.elements.map(({ id }) => id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.some((id) => id.startsWith("furnish") && id.includes("/"))).toBe(false);
    }
  });

  it("stands everything on its rug already", () => {
    for (const [, before] of homes) {
      const { document } = furnish(before);
      expect(standOnRugs(document).elements).toEqual(document.elements);
    }
  });

  it("keeps the home it is given", () => {
    const before = home("flat");
    const copy = structuredClone(before);
    const { document } = furnish(before);
    expect(before).toEqual(copy);
    expect(document.elements.slice(0, before.elements.length)).toEqual(before.elements);
  });

  it("furnishes only the rooms it is asked to", () => {
    const before = home("flat");
    const kitchen = shellOf(before.room).spaces.find(({ name }) => name === "Kitchen")!;
    const { document } = furnish(before, { rooms: [kitchen.id] });
    expect(added(before, document).length).toBeGreaterThan(0);
    expect(added(before, document).every((element) => roomOf(document.room, element).id === kitchen.id)).toBe(true);
  });

  it("leaves furnished rooms alone and says so", () => {
    const before = home("flat");
    const once = furnish(before);
    const twice = furnish(once.document);
    expect(twice.document.elements).toEqual(once.document.elements);
    expect(twice.notes).toHaveLength(1);
    expect(twice.notes[0]).toMatch(/^Already furnished, so left as they are: .*Kitchen.* and /);
    // The rest of the home still gets its furniture, clear of what is there.
    const bedroom = shellOf(before.room).spaces.find(({ name }) => name === "Bedroom 1")!;
    const partly = furnish(before, { rooms: [bedroom.id] }).document;
    const all = furnish(partly);
    expect(all.notes).toContain("Already furnished, so left as it is: Bedroom 1");
    expect(kindsIn(partly, all.document, "Bedroom 1")).toEqual([]);
    expect(kindsIn(partly, all.document, "Kitchen")).toContain("kitchen");
  });

  it("goes by what it is told where a name says nothing", () => {
    const before = home("court");
    const unnamed = shellOf(before.room).spaces.find(({ name }) => name === "Room 1")!;
    expect(furnish(before).notes).toEqual(["Room 1 stays empty: its name doesn't say what it is for"]);
    const { document, notes } = furnish(before, { kinds: { [unnamed.id]: "bedroom" } });
    expect(notes).toEqual([]);
    expect(kindsIn(before, document, "Room 1").some((kind) => kind.startsWith("bed"))).toBe(true);
  });

  it("raises the ceilings of rooms made for staying in", () => {
    const before = home("bay");
    const { document } = furnish(before, { coves: true });
    const raised = shellOf(document.room).spaces.filter(({ ceiling }) => ceiling.type === "tray").map(({ name }) => name);
    expect(raised.sort()).toEqual(["Bedroom", "Living room"]);
    expect(shellOf(furnish(before).document.room).spaces.every(({ ceiling }) => ceiling.type === "flat")).toBe(true);
  });

  describe("in a single room", () => {
    const empty = TEMPLATES.find(({ id }) => id === "empty")!.build(studioCatalog());
    const single = (name: string): StudioDocument => ({ ...empty, name, elements: empty.elements.filter(isOpening), room: { ...empty.room, width: 6, depth: 5 } });

    it("goes by the name of the document", () => {
      const before = single("Primary bedroom");
      const { document } = furnish(before);
      expect(added(before, document).map(({ kind }) => kind)).toContain("bed");
      expect(faultsOf(before, document)).toEqual([]);
    });

    it("goes by what it is told", () => {
      const before = single("Tuesday");
      expect(added(before, furnish(before).document)).toEqual([]);
      const { document } = furnish(before, { kinds: { "": "living" }, coves: true });
      expect(added(before, document).some(({ modelId }: Element) => modelId?.startsWith("sofa"))).toBe(true);
      expect(document.room.ceiling.type).toBe("tray");
      expect(faultsOf(before, document)).toEqual([]);
    });
  });

  it("gives a room with two names both, each in its own part", () => {
    const villa = home("villa");
    const { plan } = villa.room;
    const both = "Great room, kitchen";
    const before: StudioDocument = { ...villa, room: { ...villa.room, plan: { ...plan!, rooms: plan!.rooms.map((room) => (room.name === "Great room" ? { ...room, name: both } : room)) } } };
    const { document, notes } = furnish(before);
    const kinds = kindsIn(before, document, both);
    expect(kinds).toContain("kitchen");
    expect(kinds.some((kind) => kind.startsWith("sofa"))).toBe(true);
    expect(notes).toEqual([]);
    expect(faultsOf(before, document)).toEqual([]);
  });
});
