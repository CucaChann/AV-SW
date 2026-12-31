import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { productFor } from "../catalog/roles";
import { outdoorsOf } from "../daylight/daylight";
import { sunAt, SUNSET } from "../daylight/sun";
import { startFromPlan } from "../model/fromPlan";
import { addElement, addFixtures, addZone, removeZone } from "../model/operations";
import { parseStudioDocument } from "../model/schema";
import type { Room, StudioDocument } from "../model/types";
import { METERS_PER_FOOT } from "../model/units";
import { zonesByRoom, zoneTitle } from "../model/zones";
import { HOUSES } from "../plan/testing/houses";
import { planOf, type Drawn } from "../plan/testing/planOf";
import { fixtureSchedule } from "../report/fixtureSchedule";
import { linearSchedule } from "../report/linearSchedule";
import { loadSummary } from "../report/loadSummary";
import { buildScene } from "../scene/build";
import { roomOf } from "../scene/roomOf";
import { isIn, shellOf } from "../scene/shell";
import { fillCeiling, washWall } from "./apply";
import { autoLight } from "./autoLight";
import { zoneForNew } from "./zoning";

const catalog = studioCatalog();
const general = productFor("general", catalog);

function home(id: keyof typeof HOUSES, time = 15 * 60): StudioDocument {
  const start = startFromPlan(HOUSES[id], { name: id, height: 2.9 });
  return { ...start, view: { ...start.view, outdoors: { ...start.view.outdoors, time } } };
}
const spaceCalled = ({ room }: { room: Room }, name: RegExp) => shellOf(room).spaces.find((space) => name.test(space.name))!;
const light = (document: StudioDocument, rooms?: string[]) => autoLight(document, buildScene(document), catalog, { rooms });
const lightsIn = (document: StudioDocument, id: string) => [...document.fixtures, ...document.runs].filter((item) => roomOf(document.room, item).id === id);

describe("zones in a home", () => {
  it("gives each room its own dimmer for the same light", () => {
    const start = home("villa");
    const [a, b] = shellOf(start.room).spaces;
    const put = (document: StudioDocument, [x, z]: readonly [number, number]) => {
      const item = { product: general, mount: "ceiling" as const, position: [x, 2.9, z] as [number, number, number], normal: [0, -1, 0] as [number, number, number] };
      const zone = zoneForNew(document, catalog, general, null, item);
      return addFixtures(zone.document, [{ ...item, zoneId: zone.zoneId }]).document;
    };
    const lit = [a.middle, b.middle, a.middle].reduce(put, start);
    expect(lit.zones.map(({ name, roomId }) => [name, roomId])).toEqual([["Downlights", a.id], ["Downlights", b.id]]);
    expect(lit.fixtures.map(({ zoneId }) => lit.zones.findIndex(({ id }) => id === zoneId))).toEqual([0, 1, 0]);
    expect(lit.zones.map((zone) => zoneTitle(lit.room, zone))).toEqual([`${a.name} downlights`, `${b.name} downlights`]);
    // The room's name isn't said twice, and one that is gone isn't said at all.
    expect(zoneTitle(lit.room, { name: `${a.name} island`, roomId: a.id })).toBe(`${a.name} island`);
    expect(zoneTitle(lit.room, { name: "Downlights", roomId: "gone" })).toBe("Downlights");
    expect(zoneTitle(lit.room, { name: "LED tape", roomId: b.id })).toBe(`${b.name} LED tape`);
    expect(parseStudioDocument(JSON.parse(JSON.stringify(lit))).zones).toEqual(lit.zones);
  });

  it("moves lights of a deleted zone to one in the same room", () => {
    let document = light(home("flat")).document;
    const { spaces } = shellOf(document.room);
    const last = spaces[spaces.length - 1];
    const extra = addZone(document, "Lamps", "phase", last.id);
    document = extra.document;
    const own = document.zones.find((zone) => zone.roomId === last.id && zone.id !== extra.id)!;
    const after = removeZone(document, own.id);
    for (const item of lightsIn(after, last.id)) expect(after.zones.find(({ id }) => id === item.zoneId)!.roomId).toBe(last.id);
  });

  it("lists zones room by room", () => {
    const { document } = light(home("flat"));
    const groups = zonesByRoom({ ...document, zones: [...document.zones, { id: "all", name: "Everything", control: "phase" }] });
    expect(groups[0]).toMatchObject({ id: "", zones: [{ id: "all" }] });
    expect(groups.slice(1).map(({ id }) => id)).toEqual(shellOf(document.room).spaces.map(({ id }) => id));
  });

  it("counts rooms that have the same name", () => {
    const names = ["Closet", "Closet", "Closet 2", "", "Hall"];
    const across = [3, 6, 9, 12].map((x): Drawn => [x, 0, x, 3]);
    const draft = planOf([[0, 0, 15, 0], [15, 0, 15, 3], [15, 3, 0, 3], [0, 3, 0, 0], ...across]);
    const rooms = names.map((name, i) => ({ id: `r${i}`, name, x: 1.5 + i * 3, z: 1.5 }));
    const { room } = startFromPlan({ plan: { ...draft, rooms }, openings: [] }, { name: "Row", height: 2.7 });
    expect(shellOf(room).spaces.map(({ id, name }) => [id, name]).sort()).toEqual([["r0", "Closet"], ["r1", "Closet 3"], ["r2", "Closet 2"], ["r3", "Room"], ["r4", "Hall"]]);
  });
});

describe("light every room", () => {
  it.each(Object.keys(HOUSES) as Array<keyof typeof HOUSES>)("lights all of %s with a set of scenes", (id) => {
    const start = home(id);
    const { document, notes } = light(start);
    const { spaces } = shellOf(document.room);
    for (const space of spaces) {
      const lights = lightsIn(document, space.id);
      expect(lights.length, space.name).toBeGreaterThan(0);
      // On the dimmers of its own room, and nowhere outside of it.
      for (const item of lights) expect(document.zones.find((zone) => zone.id === item.zoneId)!.roomId).toBe(space.id);
      for (const item of document.fixtures.filter((fixture) => lights.includes(fixture))) expect(isIn(space, [item.position[0], item.position[2]])).toBe(true);
    }
    expect(document.scenes.map(({ name }) => name)).toEqual(["Evening", "Entertain", "Bright", "Late night"]);
    for (const scene of document.scenes) expect(Object.keys(scene.zones).sort()).toEqual(document.zones.map((zone) => zone.id).sort());
    expect(() => parseStudioDocument(JSON.parse(JSON.stringify(document)))).not.toThrow();
    // Lamps hardly show at three in the afternoon.
    expect(sunAt(document.site, outdoorsOf(document)).altitude).toBeLessThan(SUNSET);
    expect(notes.map(({ text }) => text).join("\n")).toMatch(/Downlights: \d+ in \d+ rooms; up to .+ apart stays even[^]*7:15 PM outside/);
  });

  it("puts a downlight every 4 to 6 ft, whatever the brand", () => {
    const start = home("villa");
    for (const recessed of [undefined, "DMF", "Ketra", "Element"]) {
      const { document } = autoLight(start, buildScene(start), catalog, { brands: { recessed } });
      for (const space of shellOf(document.room).spaces.filter(({ size }) => size > 12)) {
        // As if every light had a square of its own.
        const each = Math.sqrt(space.size / lightsIn(document, space.id).length) / METERS_PER_FOOT;
        expect(each, `${recessed ?? "Generic"} in ${space.name}`).toBeGreaterThan(4);
        expect(each, `${recessed ?? "Generic"} in ${space.name}`).toBeLessThan(6.6);
      }
    }
  });

  it("keeps closets dark in the evening and a little light on the way to the bath", () => {
    const { document } = light(home("villa"));
    const level = (name: RegExp, scene: string) => {
      const zone = document.zones.find((item) => item.roomId === spaceCalled(document, name).id && item.name === "Downlights")!;
      return document.scenes.find((item) => item.name === scene)!.zones[zone.id].level;
    };
    const names = shellOf(document.room).spaces.map((space) => space.name);
    expect(names.join()).toMatch(/closet/i);
    expect([level(/closet/i, "Evening"), level(/closet/i, "Bright")]).toEqual([0, 1]);
    expect(level(/bath/i, "Late night")).toBeGreaterThan(0);
    expect(level(/bath/i, "Late night")).toBeLessThan(0.1);
  });

  it("lights one room and leaves the others alone", () => {
    const start = home("villa");
    const [first, second] = shellOf(start.room).spaces;
    const one = light(start, [first.id]).document;
    expect(new Set([...one.fixtures, ...one.runs].map((item) => roomOf(one.room, item).id))).toEqual(new Set([first.id]));
    expect(one.scenes).toHaveLength(4);
    const two = light(one, [second.id]).document;
    // The first room keeps its lights and dimmers, and the scenes take in the second.
    for (const key of ["fixtures", "zones"] as const) expect(two[key].slice(0, one[key].length)).toEqual(one[key]);
    expect(two.scenes.map(({ id }) => id)).toEqual(one.scenes.map(({ id }) => id));
    for (const scene of two.scenes) for (const zone of one.zones) expect(scene.zones[zone.id]).toEqual(one.scenes.find(({ id }) => id === scene.id)!.zones[zone.id]);
    const added = two.zones.find((zone) => zone.roomId === second.id)!;
    expect(two.scenes.map((scene) => scene.zones[added.id].level)).toEqual([0.15, 0.5, 1, 0]);
    // Doing the first one again changes nothing in the second.
    const again = light(two, [first.id]).document;
    expect(lightsIn(again, second.id)).toEqual(lightsIn(two, second.id));
    expect(again.fixtures).toHaveLength(two.fixtures.length);
    expect(again.zones).toHaveLength(two.zones.length);
  });

  it("sets up scenes for a home that was lit by hand so far", () => {
    const start = home("flat");
    const [first, second] = shellOf(start.room).spaces;
    const byHand = fillCeiling(start, catalog, general, first).document;
    const { document } = light(byHand, [second.id]);
    expect(document.scenes.map(({ name }) => name)).toEqual(["Evening", "Entertain", "Bright", "Late night", "Full"]);
    const [old] = byHand.zones;
    expect(document.scenes.map((scene) => scene.zones[old.id].level)).toEqual([0.15, 0.5, 1, 0, 1]);
    const added = document.zones.find((zone) => zone.roomId === second.id)!;
    expect(document.scenes.map((scene) => scene.zones[added.id].level)).toEqual([0.15, 0.5, 1, 0, 1]);
  });
});

describe("one room of a home", () => {
  it("fills its ceiling and washes its walls without touching the next room", () => {
    const start = home("villa");
    for (const space of shellOf(start.room).spaces) {
      const { document, ids } = fillCeiling(start, catalog, general, space);
      expect(ids.length).toBeGreaterThan(0);
      expect(lightsIn(document, space.id)).toHaveLength(ids.length);
      const wall = space.faces.reduce((a, b) => (b.length > a.length ? b : a));
      const washed = washWall(start, catalog, productFor("wash", catalog), wall.id);
      expect(lightsIn(washed.document, space.id)).toHaveLength(washed.ids.length);
      expect(new Set(washed.document.fixtures.map(({ zoneId }) => washed.document.zones.find(({ id }) => id === zoneId)!.roomId))).toEqual(new Set([space.id]));
    }
  });

  it("names the room in the schedules and adds up the floor of all rooms", () => {
    const start = home("villa");
    const space = spaceCalled(start, /living|great/i);
    const wall = space.faces.reduce((a, b) => (b.length > a.length ? b : a));
    const shelves = addElement(start, { kind: "bookcase", name: "Bookcase", wall: wall.id, along: 0, x: 0, z: 0, elevation: 0, rotation: 0, params: {}, finishes: {} });
    const { document } = light(shelves.document);
    const scene = buildScene(document);
    const zoneNames = fixtureSchedule(document, scene, catalog).rows.flatMap((row) => row.zones);
    expect(zoneNames).toContain(`${space.name} downlights`);
    expect(new Set(zoneNames).size).toBe(zoneNames.length);
    expect(linearSchedule(document, scene, catalog).rows.map((row) => row.location)).toContain(`${space.name}, bookcase`);
    const sum = shellOf(document.room).spaces.reduce((total, { size }) => total + size, 0);
    expect(loadSummary(document, scene, catalog).floorArea).toBeCloseTo(sum, 6);
    expect(sum).toBeLessThan(document.room.width * document.room.depth);
  });
});
