import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { autoLight } from "../layout/autoLight";
import { furnish } from "../layout/furnish";
import { assembleLights, LayerTable } from "../light/assemble";
import { startFromPlan } from "../model/fromPlan";
import { addRun } from "../model/operations";
import type { Room, Vec3 } from "../model/types";
import { FLAT } from "../plan/testing/houses";
import { buildScene } from "../scene/build";
import { lookOver } from "../scene/roomView";
import { shellOf } from "../scene/shell";
import { cutawayFrom, wallOfRun } from "./cutaway";

const finishes = { floor: "a", ceiling: "b", north: "c", east: "c", south: "c", west: "c" };
const box: Room = { width: 6, depth: 4, height: 2.7, ceiling: { type: "flat" }, finishes, baseboard: true };
const flat: Room = { ...box, width: 21.6, depth: 16.8, plan: FLAT.plan };

const hiddenFrom = (room: Room, eye: Vec3) => {
  const { outside, hides } = cutawayFrom(room, eye);
  return { outside, hidden: [...shellOf(room).faces.keys(), "ceiling"].filter((group) => hides(group)) };
};

describe("what is left out of a view from outside", () => {
  it("is nothing while the camera is in the room", () => {
    expect(hiddenFrom(box, [0, 1.6, 0])).toEqual({ outside: false, hidden: [] });
    expect(hiddenFrom(box, [2.99, 2.69, -1.99])).toEqual({ outside: false, hidden: [] });
  });

  it("is whatever has its back to the camera", () => {
    expect(hiddenFrom(box, [0, 1.6, -5])).toEqual({ outside: true, hidden: ["north"] });
    expect(hiddenFrom(box, [5, 1.6, 4])).toEqual({ outside: true, hidden: ["east", "south"] });
    expect(hiddenFrom(box, [0, 6, 0])).toEqual({ outside: true, hidden: ["ceiling"] });
    expect(hiddenFrom(box, [-7, 5, 0])).toEqual({ outside: true, hidden: ["west", "ceiling"] });
    expect(cutawayFrom(box, [0, 6, 0]).hides(undefined)).toBe(false);
  });

  it("is nothing in a home, not even in a doorway", () => {
    expect(hiddenFrom(flat, [3, 1.6, 2])).toEqual({ outside: false, hidden: [] });
    // Between the living room and the hall, in the wall.
    expect(hiddenFrom(flat, [4.7, 1.6, 3.9])).toEqual({ outside: false, hidden: [] });
  });

  it("opens every room of a home on the side of the camera", () => {
    const { faces } = shellOf(flat);
    const { outside, hidden } = hiddenFrom(flat, [5, 9, 14]);
    expect(outside).toBe(true);
    expect(hidden).toContain("ceiling");
    // Seen from the south, the walls that look north are gone in every room, and those that look south are all there.
    for (const { id, normal } of faces.values()) if (Math.abs(normal[1]) > 0.5) expect(hidden.includes(id), id).toBe(normal[1] < 0);
    // From straight above only the ceilings are gone where the camera is, and one side of the walls elsewhere.
    const above = cutawayFrom(flat, [3, 12, 2]);
    for (const { id, spaceId } of faces.values()) if (spaceId === "r0") expect(above.hides(id), id).toBe(false);
  });

  it("is only the ceiling in the plan view, wherever it is moved to", () => {
    const groups = [...shellOf(flat).faces.keys(), "ceiling"];
    for (const [x, z] of [[8, 6], [3, 2], [-4, 20]]) expect(groups.filter(cutawayFrom(flat, [x, 20, z], true).hides)).toEqual(["ceiling"]);
  });

  it("has the outer walls only from inside, where a window may look at them", () => {
    expect(cutawayFrom(flat, [3, 1.6, 2]).hides("facade")).toBe(false);
    for (const eye of [[5, 9, 14], [3, 12, 2], [-4, 1.6, 3]] as Vec3[]) expect(cutawayFrom(flat, eye).hides("facade"), `${eye}`).toBe(true);
    expect(cutawayFrom(flat, [8, 20, 6], true).hides("facade")).toBe(true);
  });

  it("goes by the height of the room below", () => {
    const tall: Room = { ...flat, plan: { ...FLAT.plan, rooms: FLAT.plan.rooms.map((room) => (room.id === "r0" ? { ...room, height: 4 } : room)) } };
    expect(cutawayFrom(tall, [3, 3.5, 2]).outside).toBe(false);
    expect(cutawayFrom(tall, [8.4, 3.5, 2]).outside).toBe(true);
  });
});

describe("linear light in a view from outside", () => {
  const catalog = studioCatalog();
  const furnished = furnish(startFromPlan(FLAT, { name: "Flat", height: 2.7 })).document;
  const lit = autoLight(furnished, buildScene(furnished), catalog, {}).document;

  it("goes with the piece it is in", () => {
    const { meshes, ...rest } = buildScene(lit);
    const { runs } = assembleLights(lit, { meshes, ...rest }, catalog, new LayerTable());
    const { hides } = cutawayFrom(lit.room, lookOver(lit.room).position);
    let gone = 0;
    for (const placed of runs) {
      const piece = meshes.filter(({ owner }) => owner.kind === "element" && owner.id === placed.slot?.ownerId);
      if (piece.length === 0) continue;
      const hidden = piece.every(({ hideBehind }) => hides(hideBehind));
      expect(hides(wallOfRun(lit.room, lit.elements, placed) ?? undefined), placed.slot!.label).toBe(hidden);
      if (hidden) gone += 1;
    }
    expect(gone).toBeGreaterThan(10);
  });

  it("goes with the wall it was drawn on", () => {
    const wall = [...shellOf(lit.room).faces.values()].find(({ length }) => length > 3)!;
    const at = (along: number, off: number): Vec3 => [wall.a[0] + wall.right[0] * along + wall.normal[0] * off, 1, wall.a[1] + wall.right[1] * along + wall.normal[1] * off];
    const wallOf = (off: number, normal: Vec3) => {
      const { document } = addRun({ ...lit, runs: [] }, { product: lit.runs[0].product, start: at(1, off), end: at(2, off), normal, zoneId: lit.zones[0].id });
      return wallOfRun(document.room, document.elements, assembleLights(document, buildScene(document), catalog, new LayerTable()).runs[0]);
    };
    expect(wallOf(0.01, [wall.normal[0], 0, wall.normal[1]])).toBe(wall.id);
    // On the side of an island in the middle of the room, and on the ceiling.
    expect(wallOf(1.5, [wall.normal[0], 0, wall.normal[1]])).toBeNull();
    expect(wallOf(0.3, [0, -1, 0])).toBeNull();
  });
});
