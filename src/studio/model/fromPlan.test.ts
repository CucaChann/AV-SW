import { describe, expect, it } from "vitest";
import { distance } from "../plan/geometry";
import { HOUSES } from "../plan/testing/houses";
import type { PlanDraft } from "../plan/types";
import { buildScene } from "../scene/build";
import { shellOf } from "../scene/shell";
import { openingsOf, startFromPlan } from "./fromPlan";

const homes = Object.entries(HOUSES);
const start = (draft: PlanDraft) => startFromPlan(draft, { name: "Home", height: 2.8 });

describe("a home from a floor plan", () => {
  it.each(homes)("has every room and opening of the %s", (_, draft) => {
    const home = start(draft);
    expect(shellOf(home.room).spaces.map(({ name }) => name).sort()).toEqual(draft.plan.rooms.map(({ name }) => name).sort());
    expect(home.elements).toHaveLength(draft.openings.length);
  });

  it.each(homes)("gives the openings of the %s back as they were", (_, draft) => {
    const home = start(draft);
    const back = new Map(openingsOf(home).map((opening) => [opening.id, opening]));
    for (const opening of draft.openings) {
      const found = back.get(opening.id)!;
      expect(found.wallId).toBe(opening.wallId);
      expect(found.kind).toBe(opening.kind);
      expect(found.at).toBeCloseTo(opening.at, 6);
      expect(found.width).toBeCloseTo(opening.width, 6);
      expect([found.sill, found.head].map((value) => Math.round(value * 1e6))).toEqual([opening.sill, opening.head].map((value) => Math.round(value * 1e6)));
      if (opening.hinge) expect(found.hinge).toBe(opening.hinge);
      if (opening.opens) expect(found.opens).toBe(opening.opens);
    }
  });

  it("hangs a door on the side it opens to, with its hinges at the right end", () => {
    const { room, elements } = start(HOUSES.flat);
    const { faces, spaces } = shellOf(room);
    const at = (name: string) => elements.find((item) => item.name === name)!;
    const nameOf = (wall: string | null) => spaces.find(({ id }) => id === faces.get(wall!)!.spaceId)!.name;
    // The door from the hall to the bath opens to the south, into the bath, and its hinges are at the west end.
    const bath = at("Door, Bath to Hall");
    expect(nameOf(bath.wall)).toBe("Bath");
    // Seen from the south, west is on the left.
    expect(bath.params.hinges).toBe(0);
  });

  it("cuts a door into the walls of both rooms, exactly opposite each other", () => {
    const { room, elements } = start(HOUSES.villa);
    const { openings } = buildScene({ room, elements });
    const { faces } = shellOf(room);
    const place = (wall: string, u: number) => {
      const { a, b, right } = faces.get(wall)!;
      return [(a[0] + b[0]) / 2 + right[0] * u, (a[1] + b[1]) / 2 + right[1] * u] as [number, number];
    };
    const inside = openings.filter(({ depth }) => depth !== undefined);
    expect(inside.length).toBeGreaterThan(20);
    for (const one of inside) {
      const partner = inside.find((other) => other !== one && other.wall !== one.wall && distance(place(other.wall, other.u1), place(one.wall, one.u0)) < one.depth! + 1e-6 && distance(place(other.wall, other.u0), place(one.wall, one.u1)) < one.depth! + 1e-6);
      expect(partner).toBeDefined();
      expect(faces.get(partner!.wall)!.spaceId).not.toBe(faces.get(one.wall)!.spaceId);
    }
  });

  it("lets daylight in through outside walls only", () => {
    const { room, elements } = start(HOUSES.villa);
    const outside = HOUSES.villa.openings.filter(({ kind }) => kind === "window" || kind === "sliding-door").length;
    expect(buildScene({ room, elements }).openings.filter(({ window }) => window)).toHaveLength(outside);
  });

  it("puts the middle of the floor in the middle", () => {
    for (const [, draft] of homes) {
      const { left, right, top, bottom } = shellOf(start(draft).room).bounds;
      expect(Math.abs(left + right)).toBeLessThan(0.35);
      expect(Math.abs(top + bottom)).toBeLessThan(0.35);
    }
  });
});
