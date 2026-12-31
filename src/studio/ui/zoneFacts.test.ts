import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { updateElement } from "../model/operations";
import { updateRoom } from "../model/roomChange";
import { TEMPLATES } from "../model/templates";
import type { StudioDocument } from "../model/types";
import { feet } from "../model/units";
import { studioReport } from "../report";
import { catalog as testCatalog, choose, sceneOf, TestRoom } from "../report/testRoom";
import { buildScene } from "../scene/build";
import { zoneFacts } from "./zoneFacts";

const catalog = studioCatalog();
const template = (id: string) => TEMPLATES.find((item) => item.id === id)!.build(catalog);
/** One zone by name, as the Controls panel has it. */
const zone = (document: StudioDocument, name: string) =>
  zoneFacts(document, buildScene(document), catalog).get(document.zones.find((item) => item.name === name)!.id)!;
const kitchenWall = (document: StudioDocument, width: number) => {
  const wall = document.elements.find((item) => item.kind === "kitchen")!;
  return updateElement(document, wall.id, { params: { ...wall.params, width } });
};

describe("zones in the Controls panel", () => {
  it.each<[string, StudioDocument]>([
    ["a bedroom that gets wider", updateRoom(template("bedroom"), { width: feet(32) })],
    ["a bedroom that gets smaller", updateRoom(template("bedroom"), { width: feet(14), depth: feet(14) })],
    ["a kitchen wall that gets shorter", kitchenWall(template("kitchen"), feet(9))],
    ...TEMPLATES.map(({ id }): [string, StudioDocument] => [`the starter room "${id}"`, template(id)]),
  ])("have the watts of the Loads report in %s", (_name, document) => {
    const scene = buildScene(document);
    const { zones } = studioReport(document, scene, catalog).loads;
    const facts = zoneFacts(document, scene, catalog);
    expect(facts.size).toBe(document.zones.length);
    for (const load of zones) if (load.zone) expect(facts.get(load.zone.id)!.watts, load.zoneName).toBe(load.watts);
  });

  it("follow the length of the light in coves and millwork", () => {
    const bedroom = template("bedroom");
    // Twice the way around takes twice the light.
    const { width, depth } = bedroom.room;
    const big = updateRoom(bedroom, { width: width * 2, depth: depth * 2 });
    expect(zone(big, "Cove").watts / zone(bedroom, "Cove").watts).toBeGreaterThan(1.9);
    const kitchen = template("kitchen");
    const wall = kitchen.elements.find((item) => item.kind === "kitchen")!;
    const half = kitchenWall(kitchen, wall.params.width / 2);
    expect(zone(half, "Under cabinets").watts).toBeLessThan(zone(kitchen, "Under cabinets").watts * 0.6);
  });

  it("say what is on them, and whether watts are missing", () => {
    const room = new TestRoom();
    const [lights, spare] = [room.zone("Lights"), room.zone("Spare")];
    const nine = choose("generic-downlight", { generic: { beamDeg: 40, lumens: 750, watts: 9 } });
    const first = room.fixture(lights, nine, 0, 0);
    room.fixture(lights, nine, 1, 0);
    const read = () => zoneFacts(room.document, sceneOf(room.document), testCatalog);
    expect(read().get(lights)).toMatchObject({ lights: 2, watts: 18, incomplete: false, first: { kind: "fixture", id: first } });
    expect(read().get(lights)!.families.map(({ id }) => id)).toEqual(["generic-downlight"]);
    expect(read().get(spare)).toEqual({ lights: 0, families: [], watts: 0, incomplete: false, first: null });
    // No watts are listed for this version, so the real load is higher.
    room.fixture(lights, choose("test-spot", { optionId: "bare" }), 2, 0);
    expect(read().get(lights)).toMatchObject({ lights: 3, watts: 18, incomplete: true });
  });

  it("say nothing about how a product dims that the catalog doesn't have", () => {
    const room = new TestRoom();
    const lights = room.zone("Lights");
    room.fixture(lights, { ...choose("generic-downlight"), familyId: "gone" }, 0, 0);
    room.fixture(lights, choose("generic-pendant-cone"), 1, 0);
    const facts = zoneFacts(room.document, sceneOf(room.document), testCatalog).get(lights)!;
    expect(facts.lights).toBe(2);
    expect(facts.families.map(({ id }) => id)).toEqual(["generic-pendant-cone"]);
  });
});
