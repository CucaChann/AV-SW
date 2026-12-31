import { describe, expect, it } from "vitest";
import type { Room } from "../model/types";
import { FLAT } from "../plan/testing/houses";
import { shellOf } from "./shell";
import { surfaceName, surfacePart, theSurface } from "./surfaceNames";

const finishes = { floor: "a", ceiling: "b", north: "c", east: "c", south: "c", west: "c" };
const box: Room = { width: 6, depth: 4, height: 2.7, ceiling: { type: "flat" }, finishes, baseboard: true };
const flat: Room = { ...box, width: 21.6, depth: 16.8, plan: FLAT.plan };

describe("names of surfaces", () => {
  it("are short in a single room", () => {
    expect(["north", "west", "floor", "ceiling"].map((id) => surfaceName(box, id))).toEqual(["North wall", "West wall", "Floor", "Ceiling"]);
    expect([theSurface(box, "east"), theSurface(box, "ceiling")]).toEqual(["the east wall", "the ceiling"]);
  });

  it("say which room of a home they are in", () => {
    expect([surfaceName(flat, "floor/r3"), theSurface(flat, "ceiling/r4"), surfacePart(flat, "floor/r3")]).toEqual(["Bedroom 1, floor", "the ceiling of Bath", "Floor"]);
    const bedroom = shellOf(flat).spaces.find(({ name }) => name === "Bedroom 1")!;
    expect(bedroom.faces.map(({ id }) => theSurface(flat, id))).toEqual(["north", "east", "south", "west"].map((side) => `the ${side} wall of Bedroom 1`));
  });

  it("count walls on the same side", () => {
    const hall = shellOf(flat).spaces.find(({ name }) => name === "Hall")!;
    const names = hall.faces.map(({ id }) => surfaceName(flat, id));
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((name) => name.startsWith("Hall, south wall"))).toEqual(["Hall, south wall 1", "Hall, south wall 2"]);
  });
});
