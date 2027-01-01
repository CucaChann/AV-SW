import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { furnish } from "../layout/furnish";
import { madeUpHome } from "../layout/furnish/testing/homes";
import { openingsOf, startFromPlan } from "../model/fromPlan";
import { addElement } from "../model/operations";
import { updatePlan } from "../model/roomChange";
import { TEMPLATES } from "../model/templates";
import type { Element, StudioDocument } from "../model/types";
import { moveWall } from "../plan/edit";
import { along } from "../plan/geometry";
import { HOUSES } from "../plan/testing/houses";
import { buildScene } from "../scene/build";
import { doorwaysOf } from "../scene/doorways";
import { faceOf } from "../scene/frames";
import { blockedDoors } from "./blocked";
import { checks } from "./checks";
import type { ReportInput } from "./input";

const flat = startFromPlan(HOUSES.flat, { name: "Flat", height: 2.9 });
const told = (document: StudioDocument) => blockedDoors({ document } as ReportInput).map(({ detail }) => detail);

describe("a door that can't open", () => {
  const { wall, u0, u1, behind } = doorwaysOf(flat).find(({ spaceId, swing }) => swing.length > 0 && flat.room.plan!.rooms.find(({ id }) => id === spaceId)!.name === "Bedroom 1")!;
  const face = faceOf(flat.room, wall);
  const wide = behind[0][1] - behind[0][0];
  const [hinge, way] = behind[0][1] === u0 ? [u0, 1] : [u1, -1];
  /** A table of so many metres, so far from the hinge toward the other side of the door and into the room. */
  const withTable = (out: number, into: number, { kind = "table", size = 0.6 } = {}) => {
    const [x, z] = along(along(face.a, face.right, face.length / 2 + hinge + out * way), face.normal, into);
    const piece: Omit<Element, "id"> = { kind, name: "Small table", wall: null, along: 0, x, z, rotation: 0, elevation: 0, params: { width: size, depth: size, height: 0.5 }, finishes: {} };
    return addElement(flat, piece).document;
  };

  it("names the piece that it hits", () => {
    expect(told(withTable(wide / 2, wide / 2))).toEqual(["Small table: Door, Bedroom 1 to Hall hits it when it opens. Move it, or make it smaller."]);
  });

  it("says nothing about what it goes past, over or under", () => {
    // Behind the leaf, in the corner that it never gets to, and past its reach.
    for (const [out, into] of [[-0.35, wide / 2], [wide + 0.1, wide + 0.1], [wide / 2, wide + 0.35]]) expect([out, into, told(withTable(out, into))]).toEqual([out, into, []]);
    expect(told(withTable(wide / 2, wide / 2, { kind: "rug", size: 1 }))).toEqual([]);
    // In the hall, on the other side of the wall.
    expect(told(withTable(wide / 2, -0.4))).toEqual([]);
  });

  it("is found after a wall moved, and never in a room that comes with the program or that it furnished", () => {
    const home = furnish(flat, {}).document;
    const shorter = updatePlan(home, moveWall({ plan: home.room.plan!, openings: openingsOf(home) }, "w2", 0.3));
    expect(told(shorter)).toEqual(["Bed, Bedroom 2: Door, Bedroom 2 to Hall hits it when it opens. Move it, or make it smaller."]);
    expect(checks(shorter, buildScene(shorter), studioCatalog()).map(({ title }) => title)).toContain("In the way of a door");
    for (const { id, build } of TEMPLATES) expect([id, told(build(studioCatalog()))]).toEqual([id, []]);
    for (const seed of [1, 2, 3, 4, 5, 6]) expect([seed, told(furnish(madeUpHome(seed), {}).document)]).toEqual([seed, []]);
    expect(told(home)).toEqual([]);
  });
});
