import { describe, expect, it } from "vitest";
import { removeAll, scalePlan, setRoom } from "../plan/edit";
import { distance } from "../plan/geometry";
import { HOUSES } from "../plan/testing/houses";
import type { PlanDraft } from "../plan/types";
import { buildScene } from "../scene/build";
import { shellOf } from "../scene/shell";
import { cantBuild, openingsOf, startFromPlan, tooLarge } from "./fromPlan";
import { parseStudioDocument } from "./schema";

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
      // Two walls that are 3 mm out of line make one side of a room, between the two.
      expect(found.at).toBeCloseTo(opening.at, 4);
      expect(found.width).toBeCloseTo(opening.width, 6);
      expect([found.sill, found.head].map((value) => Math.round(value * 1e6))).toEqual([opening.sill, opening.head].map((value) => Math.round(value * 1e6)));
      if (opening.hinge) expect(found.hinge).toBe(opening.hinge);
      if (opening.opens) expect(found.opens).toBe(opening.opens);
    }
  });

  it("gives a garage a door that comes back as one", () => {
    const home = start(HOUSES.manor);
    const doors = home.elements.filter(({ kind }) => kind === "garage-door");
    expect(doors.map(({ name, params }) => [name, params.width, params.height])).toEqual([["Garage door, Garage", 4.88, 2.134]]);
    // Closed from inside: nothing is cut out of the wall that light could come through.
    expect(buildScene({ room: home.room, elements: doors }).openings).toEqual([]);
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

  it("keeps a front door that opens outward inside, and closes it from behind", () => {
    const { room, elements } = start(HOUSES.manor);
    const front = elements.find(({ kind, params }) => kind === "door" && params.outward === 1)!;
    expect(front.name).toBe("Double door, Foyer");
    const { meshes } = buildScene({ room, elements: [front] });
    const depth = (part: string) => {
      const { positions } = meshes.find(({ id }) => id.endsWith(`/${part}`))!;
      const { a, normal } = shellOf(room).faces.get(front.wall!)!;
      return Math.max(...Array.from({ length: positions.length / 3 }, (_, i) => (positions[i * 3] - a[0]) * normal[0] + (positions[i * 3 + 2] - a[1]) * normal[1]));
    };
    expect(depth("leaf")).toBeCloseTo(-0.055, 3);
    expect(depth("stop")).toBeCloseTo(-0.027, 3);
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

  it("hangs an outward door on the same end after going through the studio", () => {
    const { plan, openings } = HOUSES.flat;
    for (const hinge of ["from", "to"] as const) {
      for (const opens of ["left", "right"] as const) {
        const home = start({ plan, openings: openings.map((opening, i) => (i === 0 ? { ...opening, hinge, opens } : opening)) });
        expect(openingsOf(home).find(({ id }) => id === openings[0].id)).toMatchObject({ hinge, opens });
      }
    }
  });

  it("puts the middle of the floor in the middle", () => {
    for (const [, draft] of homes) {
      const { left, right, top, bottom } = shellOf(start(draft).room).bounds;
      expect(Math.abs(left + right)).toBeLessThan(0.35);
      expect(Math.abs(top + bottom)).toBeLessThan(0.35);
    }
  });
});

describe("a plan that can't become a home", () => {
  const opens = (draft: PlanDraft) => {
    try {
      return parseStudioDocument(JSON.parse(JSON.stringify(start(draft)))).room.width > 0;
    } catch {
      return false;
    }
  };

  it.each(homes)("is every one that couldn't be opened again, and no other: the %s", (_, draft) => {
    for (const factor of [0.05, 0.1, 1, 4, 8, 10, 12, 14, 30]) {
      const sized = scalePlan(draft, factor);
      expect(cantBuild(sized, "imperial") === null, `${factor} times as large`).toBe(opens(sized));
    }
  });

  it("says what is wrong with it", () => {
    const shafts = HOUSES.flat.plan.rooms.reduce((draft, { id }) => setRoom(draft, id, { shaft: true }), HOUSES.flat);
    expect(opens(shafts)).toBe(false);
    expect(cantBuild(shafts, "imperial")).toMatch(/^Every room is marked as a shaft/);
    const open = removeAll(HOUSES.flat, new Set(HOUSES.flat.plan.walls.map(({ id }) => id)));
    expect(cantBuild(open, "imperial")).toMatch(/^Draw walls all the way around/);
    // 18 m, measured by 708 feet where it is 708 inches.
    expect(tooLarge(scalePlan(HOUSES.manor, 12).plan, "imperial")).toBe(`At this size the plan is 708'-8" long, and a home can be 656'-2" at most`);
    expect(tooLarge(scalePlan(HOUSES.villa, 8).plan, "metric")).toBe("At this size there is a wall 4.00 m thick, and 3.00 m is the most");
  });
});
