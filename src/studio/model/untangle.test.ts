import { describe, expect, it } from "vitest";
import { furnish } from "../layout/furnish";
import { faultsOf } from "../layout/furnish/testing/check";
import { moveWall, scalePlan } from "../plan/edit";
import { HOUSES } from "../plan/testing/houses";
import type { PlanDraft } from "../plan/types";
import { buildScene } from "../scene/build";
import { roomOf } from "../scene/roomOf";
import { isOpening, openingsOf, startFromPlan } from "./fromPlan";
import { addFixtures, addRun, standOnRugs } from "./operations";
import { noLongerFits, updatePlan } from "./roomChange";
import type { StudioDocument } from "./types";

type House = "flat" | "villa" | "manor";
const made = new Map<House, StudioDocument>();
/** A furnished home; each is made once. */
function homeOf(house: House): StudioDocument {
  const home = made.get(house) ?? furnish(startFromPlan(HOUSES[house], { name: house, height: 2.9 }), {}).document;
  made.set(house, home);
  return home;
}
const draftOf = ({ room, elements }: StudioDocument): PlanDraft => ({ plan: room.plan!, openings: openingsOf({ room, elements }) });
/** The home after a wall moved, as the program shows it. */
const withWall = (home: StudioDocument, wall: string, by: number) => standOnRugs(updatePlan(home, moveWall(draftOf(home), wall, by)));
const faults = (home: StudioDocument) => faultsOf({ ...home, elements: home.elements.filter(isOpening) }, home);
/** What shows at once: things in each other, in a wall or in a door. */
const clips = (home: StudioDocument) => faults(home).filter((fault) => /^clip|outside its room/.test(fault));
const pieces = (home: StudioDocument, name: string) => home.elements.filter((element) => element.name === name);

describe("furniture, when a wall of its home moves by a foot", () => {
  it.each<[House, string, number, string]>([
    ["flat", "w0", 0.3, "a fireplace between bookcases, and a bed between its nightstands"],
    ["flat", "w7", -0.3, "a console by the front door"],
    ["villa", "w7", 0.3, "a kitchen around a corner"],
    ["villa", "w11", 0.3, "shelves beside the door of a pantry"],
    ["villa", "w13", 0.3, "a dresser beside a door"],
    ["manor", "w0", 0.3, "a headboard from a corner to a door"],
  ])("is in nothing's way in the %s: %s by %f m, %s", (house, wall, by) => {
    const next = withWall(homeOf(house), wall, by);
    expect(clips(next)).toEqual([]);
    expect(noLongerFits(homeOf(house), next)).toBe("");
  });

  it("closes up evenly where a wall is furnished to both sides of its middle", () => {
    const next = withWall(homeOf("flat"), "w5", -0.3);
    const [fireplace, left, right] = ["Fireplace, Living room", "Bookcase, left, Living room", "Bookcase, right, Living room"].map((name) => pieces(next, name)[0]);
    expect(fireplace.along).toBeCloseTo(0, 2);
    expect(left.along).toBeCloseTo(-right.along, 2);
    expect(left.params.width).toBeCloseTo(right.params.width, 2);
    expect(right.params.width).toBeLessThan(pieces(homeOf("flat"), right.name)[0].params.width);
  });

  it("moves in sets, with the lights that hang over them", () => {
    const bare = homeOf("manor");
    const [{ x, z }] = pieces(bare, "Kitchen island, Kitchen");
    const choice = (id: string) => ({ familyId: id, optionId: id, cctK: 2700, finish: "" });
    const withPendant = addFixtures(bare, [{ product: choice("generic-pendant-globe"), mount: "pendant", position: [x + 0.3, bare.room.height, z], normal: [0, -1, 0] }]).document;
    const home = addRun(withPendant, { product: choice("generic-linear"), start: [x - 0.5, 1.7, z], end: [x + 0.5, 1.7, z], normal: [0, -1, 0], zoneId: bare.zones[0].id }).document;
    // The wall of the kitchen comes closer to its island.
    const next = withWall(home, "w11", -0.3);
    const wayOf = (id: string) => next.elements.find((element) => element.id === id)!.x - home.elements.find((element) => element.id === id)!.x;
    const [island] = pieces(home, "Kitchen island, Kitchen").map(({ id }) => wayOf(id));
    expect(island).toBeGreaterThan(0.1);
    for (const { id } of pieces(home, "Bar stool, Kitchen")) expect(wayOf(id)).toBeCloseTo(island, 2);
    expect(next.fixtures[0].position[0]).toBeCloseTo(x + 0.3 + island, 2);
    expect(next.runs[0].start).toEqual([expect.closeTo(x - 0.5 + island, 2), 1.7, expect.closeTo(z, 2)]);
  });

  it("still tells the room of the light in its edges", () => {
    const home = homeOf("flat");
    const [{ id }] = pieces(home, "Bookcase, left, Living room");
    const { slots } = buildScene(home);
    const product = { familyId: "generic-linear", optionId: "generic-linear", cctK: 2700, finish: "" };
    const lit = slots.filter(({ ownerId }) => ownerId === id).reduce((doc, slot) => addRun(doc, { product, slot, zoneId: doc.zones[0].id }).document, home);
    expect(lit.runs.length).toBeGreaterThan(0);
    // The wall goes past the place where the light was.
    const next = withWall(lit, "w4", 0.6);
    for (const run of next.runs) expect(roomOf(next.room, run).name).toBe("Living room");
  });

  it("names what has no room any more, and nothing else", () => {
    const home = homeOf("flat");
    for (const [wall, by, names] of [["w2", 0.3, ["Bed, Bedroom 2"]], ["w4", -0.3, ["Nightstand, Bedroom 1"]], ["w9", -0.3, ["Towel bar, Bath"]]] as const) {
      const next = withWall(home, wall, by);
      expect(noLongerFits(home, next)).toBe(`${names[0]} doesn't fit any more. Move it, make it smaller or delete it.`);
      expect(clips({ ...next, elements: next.elements.filter(({ name }) => !(names as readonly string[]).includes(name)) })).toEqual([]);
    }
  });

  it("names what hides a window now, unless it did before", () => {
    const [flat, manor] = [homeOf("flat"), homeOf("manor")];
    expect(noLongerFits(flat, withWall(flat, "w2", 1))).toContain("Kitchen cabinets, Kitchen");
    // Its closets go by the windows from the start.
    expect(noLongerFits(manor, updatePlan(manor, scalePlan(draftOf(manor), 0.95)))).not.toContain("Closet, Closet");
  });
});
