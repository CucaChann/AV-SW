import { describe, expect, it } from "vitest";
import type { Element, StudioDocument } from "../model/types";
import { startFromPlan } from "../model/fromPlan";
import { boundsOf } from "../plan/geometry";
import { placeRooms } from "../plan/rooms";
import { HOUSES } from "../plan/testing/houses";
import { planOf } from "../plan/testing/planOf";
import { CLEAR_WAY, doorwaysOf, isWayThrough } from "./doorways";
import { beyond, shellOf } from "./shell";

/** Two rooms of 4 x 3 m side by side, the second one named by the test. */
function twoRooms(second = "Study", width = 4) {
  const plan = planOf([[0, 0, 4 + width, 0, 0.2], [4 + width, 0, 4 + width, 3, 0.2], [4 + width, 3, 0, 3, 0.2], [0, 3, 0, 0, 0.2], [4, 0, 4, 3, 0.1]]);
  const { plan: named } = placeRooms({ ...plan, rooms: [{ id: "a", name: "Living room", x: 2, z: 1.5 }, { id: "b", name: second, x: 4 + width / 2, z: 1.5 }] });
  return startFromPlan({ plan: named, openings: [] }, { name: "Two rooms", height: 2.7 });
}

/** The wall between them, seen from one of them. */
const between = ({ room }: StudioDocument, space: "a" | "b") => shellOf(room).spaces.find(({ id }) => id === space)!.faces.find((face) => beyond(room, face, -0.3, 0.3))!;

const opening = (kind: string, wall: string, params: Record<string, number>, elevation = 0): Element => ({ id: "it", kind, name: "It", wall, along: 0, x: 0, z: 0, elevation, rotation: 0, params, finishes: {} });
const sides = (document: StudioDocument, element: Element) => doorwaysOf({ room: document.room, elements: [element] });
const size = (points: Array<[number, number]>) => {
  const { left, right, top, bottom } = boundsOf(points);
  return [right - left, bottom - top].map((n) => Math.round(n * 100) / 100);
};

describe("floor in front of doors", () => {
  const home = twoRooms();
  const wall = between(home, "a").id;

  it("covers the leaf where it swings and a clear way on the other side", () => {
    const [own, other] = sides(home, opening("door", wall, { width: 1.1, height: 2.05, leaves: 1 }));
    expect([own.spaceId, own.to, other.spaceId, other.to]).toEqual(["a", "b", "b", "a"]);
    // As deep as the leaf is wide, and a little past the casing at each side.
    expect(size(own.floor)).toEqual([1.14, 1.26]);
    expect(size(other.floor)).toEqual([CLEAR_WAY, 1.26]);
    expect(own.swing).toHaveLength(4);
    expect(other.swing).toHaveLength(0);
  });

  it("knows where a leaf lies that stands wide open", () => {
    const behind = (params: Record<string, number>) => sides(home, opening("door", wall, { height: 2.05, ...params })).map((side) => side.behind.map((span) => span.map((u) => +u.toFixed(2))));
    expect(behind({ width: 0.9 })).toEqual([[[-1.35, -0.45]], []]);
    expect(behind({ width: 0.9, hinges: 1 })).toEqual([[[0.45, 1.35]], []]);
    expect(behind({ width: 1.6 })).toEqual([[[-1.6, -0.8], [0.8, 1.6]], []]);
  });

  it("asks for less where two leaves share the way", () => {
    expect(size(sides(home, opening("door", wall, { width: 1.6, height: 2.05 }))[0].floor)).toEqual([0.9, 1.76]);
  });

  it("keeps the same way free on both sides of a passage", () => {
    const both = sides(home, opening("passage", wall, { width: 1.2, height: 2.1 }));
    expect(both.map(({ floor }) => size(floor))).toEqual([[0.9, 1.36], [0.9, 1.36]]);
    expect(both.every(({ swing }) => swing.length === 0)).toBe(true);
  });

  it("has one side where a door leads outdoors", () => {
    const outside = shellOf(home.room).spaces[0].faces.find((face) => !beyond(home.room, face, -0.3, 0.3))!.id;
    const all = sides(home, opening("door", outside, { width: 0.9, height: 2.05 }));
    expect(all).toHaveLength(1);
    expect(all[0].to).toBeNull();
    expect(all[0].swing).toHaveLength(4);
    // There it can open outward. Between two rooms it can't, whatever it was before.
    const outward = { width: 1.1, height: 2.05, leaves: 1, outward: 1 };
    expect(sides(home, opening("door", outside, outward))[0].swing).toHaveLength(0);
    expect(sides(home, opening("door", wall, outward))[0].swing).toHaveLength(4);
  });

  it("keeps the way through a garage door free, which swings over nothing", () => {
    const outside = shellOf(home.room).spaces[0].faces.find((face) => !beyond(home.room, face, -0.3, 0.3))!.id;
    const [own, ...more] = sides(home, opening("garage-door", outside, { width: 2.4, height: 2.1 }));
    expect(more).toEqual([]);
    expect(size(own.floor)).toEqual([2.56, CLEAR_WAY]);
    expect(own.swing).toEqual([]);
  });

  it("counts glass that reaches the floor as a door, and other windows not", () => {
    expect(isWayThrough(opening("window", wall, { width: 1.8, height: 2.05 }))).toBe(true);
    expect(isWayThrough(opening("window", wall, { width: 1.8, height: 1.4 }, 0.6))).toBe(false);
    expect(isWayThrough(opening("bookcase", wall, { width: 1.8, height: 2.05 }))).toBe(false);
  });

  it("needs no floor in a closet that people only reach into", () => {
    const shallow = twoRooms("Closet", 0.75);
    const [own, other] = sides(shallow, opening("window", between(shallow, "a").id, { width: 1.6, height: 2.05 }));
    expect(own.floor).toHaveLength(4);
    expect(other.floor).toHaveLength(0);
    const deep = twoRooms("Closet", 2);
    expect(sides(deep, opening("door", between(deep, "a").id, { width: 0.8, height: 2.05 })).every(({ floor }) => floor.length === 4)).toBe(true);
  });

  it("finds both sides of every inner door of a home", () => {
    const { room, elements } = startFromPlan(HOUSES.villa, { name: "Villa", height: 2.9 });
    const all = doorwaysOf({ room, elements });
    const inner = all.filter(({ to }) => to !== null);
    for (const { id, spaceId, to } of inner) expect(inner.some((other) => other.id === id && other.spaceId === to && other.to === spaceId)).toBe(true);
    expect(inner.length / 2).toBe(11);
  });
});
