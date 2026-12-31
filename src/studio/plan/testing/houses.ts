/** Made-up homes with every wall, door and window known, to check what is read from drawings of them. */
import { distance, distanceToSegment, shareAlong } from "../geometry";
import { OPENINGS } from "../openings";
import { placeRooms } from "../rooms";
import type { OpeningKind, PlanDraft, PlanOpening, Point } from "../types";
import { planOf, type Drawn } from "./planOf";

type Placed = [kind: OpeningKind, x: number, z: number, width: number, more?: Partial<PlanOpening>];

function house(walls: Drawn[], rooms: Array<[name: string, x: number, z: number]>, openings: Placed[]): PlanDraft {
  const plan = planOf(walls);
  const places = new Map(plan.corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  const named = { ...plan, rooms: rooms.map(([name, x, z], i) => ({ id: `r${i}`, name, x, z })) };
  return {
    plan: placeRooms(named).plan,
    openings: openings.map(([kind, x, z, width, more], i) => {
      const ends = plan.walls.map((wall) => [places.get(wall.from)!, places.get(wall.to)!] as const);
      const index = ends.findIndex(([a, b], j) => !plan.walls[j].open && distanceToSegment(a, b, [x, z]) < 0.01);
      const [a, b] = ends[index];
      return { id: `o${i}`, wallId: plan.walls[index].id, kind, at: shareAlong(a, b, [x, z]) * distance(a, b), sill: OPENINGS[kind].sill, head: OPENINGS[kind].head, width, ...more };
    }),
  };
}

/** Two bedrooms on one floor, with an open kitchen and an L-shaped hall. */
export const FLAT = house(
  [
    [0, 0, 10.8, 0, 0.22], [10.8, 0, 10.8, 8.4, 0.22], [10.8, 8.4, 0, 8.4, 0.22], [0, 8.4, 0, 0, 0.22],
    [6, 0, 6, 3.9], [3.4, 3.9, 10.8, 3.9], [0, 3.9, 3.4, 3.9, "open"], [3.4, 3.9, 3.4, 8.4], [6, 5.1, 10.8, 5.1], [6, 5.1, 6, 8.4], [8.2, 5.1, 8.2, 8.4],
  ],
  [["Living room", 3, 2], ["Kitchen", 1.7, 6], ["Hall", 4.7, 6], ["Bedroom 1", 8.4, 2], ["Bath", 7.1, 6.8], ["Bedroom 2", 9.5, 6.8]],
  [
    ["door", 4.7, 8.4, 0.95, { hinge: "from", opens: "right" }], ["passage", 4.7, 3.9, 1.2], ["door", 7.2, 3.9, 0.8, { hinge: "from", opens: "left" }],
    ["door", 6.8, 5.1, 0.75, { hinge: "from", opens: "right" }], ["door", 9.4, 5.1, 0.8, { hinge: "to", opens: "right" }], ["passage", 3.4, 5, 0.9],
    ["window", 2, 0, 2.4], ["window", 4.6, 0, 1.5], ["sliding-door", 0, 2, 2.4], ["window", 0, 6.4, 1.5], ["window", 8.4, 0, 2], ["window", 10.8, 2, 1.2],
    ["window", 10.8, 6.8, 1.5], ["window", 7.2, 8.4, 0.6],
  ],
);

/** The ground floor of a large house: a corridor, wide openings, thick outside walls and a fireplace standing free. */
export const VILLA = house(
  [
    [0, 0, 19, 0, 0.3], [19, 0, 19, 9, 0.3], [19, 9, 13, 9, 0.3], [13, 9, 13, 13.5, 0.3], [13, 13.5, 0, 13.5, 0.3], [0, 13.5, 0, 0, 0.3],
    [8, 0, 8, 7, 0.14], [13, 0, 13, 9, 0.14], [13, 3.8, 19, 3.8, 0.14], [15.6, 0, 15.6, 3.8, 0.14], [8, 4.6, 13, 4.6, 0.14], [10.6, 4.6, 10.6, 7, 0.14],
    [0, 7, 13, 7, 0.14], [0, 8.6, 13, 8.6, 0.14], [4.4, 8.6, 4.4, 13.5, 0.14], [8.8, 8.6, 8.8, 13.5, 0.14], [11, 8.6, 11, 13.5, 0.14], [3.6, 3, 5.2, 3, 0.5],
  ],
  [
    ["Great room", 6, 5], ["Kitchen", 10.5, 2.3], ["Pantry", 9.3, 5.8], ["Powder", 11.8, 5.8], ["Closet", 14.3, 1.9], ["Primary bath", 17.3, 1.9],
    ["Primary bedroom", 16, 6.4], ["Hall", 6, 7.8], ["Study", 2.2, 11], ["Bedroom 2", 6.6, 11], ["Bath 2", 9.9, 11], ["Laundry", 12, 11],
  ],
  [
    ["passage", 8, 2.4, 2.6], ["door", 13, 7.8, 0.9, { hinge: "to", opens: "left" }], ["door", 14.3, 3.8, 0.8, { hinge: "from", opens: "left" }], ["double-door", 17, 3.8, 1.2, { opens: "left" }],
    ["door", 9, 4.6, 0.75, { hinge: "to", opens: "right" }], ["passage", 3, 7, 1.8], ["door", 11.8, 7, 0.75, { hinge: "from", opens: "left" }], ["double-door", 2.2, 8.6, 1.5, { opens: "right" }],
    ["door", 7.9, 8.6, 0.85, { hinge: "to", opens: "right" }], ["door", 9.6, 8.6, 0.75, { hinge: "from", opens: "right" }], ["door", 12, 8.6, 0.8, { hinge: "from", opens: "right" }],
    ["door", 13, 11, 0.9, { hinge: "from", opens: "right" }], ["door", 0, 7.8, 1.1, { hinge: "from", opens: "right" }],
    ["window", 0, 2, 2.4], ["window", 0, 5, 2.4], ["sliding-door", 4, 0, 4.2], ["window", 10.5, 0, 2.4], ["window", 17.3, 0, 1.5], ["window", 19, 6.4, 3], ["window", 16, 9, 2.4],
    ["window", 0, 11, 1.8], ["window", 2.2, 13.5, 1.8], ["window", 6.6, 13.5, 2.4], ["window", 9.9, 13.5, 0.7],
  ],
);

/** Walls that aren't square to each other: a bay window, a cut corner and a slanted partition. */
export const BAY = house(
  [
    [0, 0, 5, 0, 0.2], [5, 0, 6.2, -1.2, 0.2], [6.2, -1.2, 8.2, -1.2, 0.2], [8.2, -1.2, 9.4, 0, 0.2], [9.4, 0, 12, 0, 0.2], [12, 0, 12, 6, 0.2], [12, 6, 9, 9, 0.2], [9, 9, 0, 9, 0.2], [0, 9, 0, 0, 0.2],
    [5, 0, 5, 5.4, 0.12], [0, 5.4, 5, 5.4, 0.12], [5, 5.4, 8.6, 9, 0.12],
  ],
  [["Bedroom", 2.5, 2.7], ["Kitchen", 3, 7.3], ["Living room", 8.5, 3]],
  [
    ["door", 5, 4.4, 0.85, { hinge: "to", opens: "left" }], ["passage", 6.6, 7, 0.9], ["door", 10.5, 7.5, 0.95, { hinge: "from", opens: "right" }], ["window", 5.6, -0.6, 0.9], ["window", 7.2, -1.2, 1.4], ["window", 8.8, -0.6, 0.9],
    ["window", 2.5, 0, 1.8], ["window", 0, 2.7, 1.5], ["window", 0, 7.2, 1.5], ["window", 12, 3, 2.4],
  ],
);

/**
 * A family home with what makes plans hard: closets behind sliding doors, a
 * stair between walls, a garage with a wide door, doors right in corners,
 * a pocket door and columns.
 */
export const MANOR = house(
  [
    [0, 0, 18, 0, 0.25], [18, 0, 18, 12, 0.25], [18, 12, 0, 12, 0.25], [0, 12, 0, 0, 0.25],
    [5, 0, 5, 12, 0.11], [0, 4.2, 5, 4.2, 0.11], [0, 4.95, 5, 4.95, 0.11], [2.5, 4.2, 2.5, 4.95, 0.11], [0, 9, 5, 9, 0.11],
    [5, 6.5, 12, 6.5, 0.11], [6.25, 6.5, 6.25, 10.5, 0.11], [12, 0, 12, 12, 0.15], [12, 6.5, 18, 6.5, 0.15], [15.5, 4.4, 18, 4.4, 0.11], [15.5, 4.4, 15.5, 6.5, 0.11],
  ],
  [
    ["Bedroom 1", 2.5, 2], ["Closet", 1.2, 4.57], ["Closet 2", 3.8, 4.57], ["Bedroom 2", 2.5, 7], ["Bath", 2.5, 10.5], ["Great room", 8.5, 3], ["Foyer", 9, 9.5],
    ["Kitchen", 14, 2.5], ["Pantry", 16.8, 5.4], ["Garage", 15, 9.5],
  ],
  [
    ["door", 5, 3.72, 0.8, { hinge: "to", opens: "right" }], ["sliding-door", 1.25, 4.2, 1.8], ["sliding-door", 3.75, 4.95, 1.8], ["door", 5, 5.45, 0.8, { hinge: "from", opens: "right" }], ["passage", 5, 11.2, 0.76],
    ["passage", 9, 6.5, 2], ["double-door", 9, 12, 1.6, { opens: "left" }], ["passage", 12, 3, 1.6], ["door", 12, 8, 0.85, { hinge: "from", opens: "left" }], ["door", 15.5, 5, 0.7, { hinge: "to", opens: "left" }],
    ["garage-door", 15, 12, 4.88], ["window", 2.5, 0, 2.4], ["window", 0, 2, 1.2], ["window", 0, 7, 1.8], ["window", 0, 10.5, 0.7], ["sliding-door", 8.5, 0, 3.6], ["window", 14.8, 0, 1.8], ["window", 18, 2, 1.5], ["window", 7.4, 12, 0.5],
  ],
);

const ROUND = Array.from({ length: 9 }, (_, i): Point => [Number((7 + 3 * Math.cos((i * Math.PI) / 16)).toFixed(4)), Number((7 + 3 * Math.sin((i * Math.PI) / 16)).toFixed(4))]);

/** A modern house: a round wall, a long wall of glass, a wall that gets thinner, one that is 3 mm out of line, and a room without a name. */
export const COURT = house(
  [
    [0, 0, 9, 0, 0.3], [9, -0.05, 16, -0.05, 0.2], [16, -0.05, 16, 7, 0.2], [16, 7, 10, 7, 0.2], ...ROUND.slice(1).map((p, i): Drawn => [ROUND[i][0], ROUND[i][1], p[0], p[1], 0.2]), [7, 10, 0, 10, 0.3], [0, 10, 0, 0, 0.3],
    [6, 0, 6, 4, 0.12], [6.003, 4, 6.003, 6.5, 0.12], [0, 6.5, 6.003, 6.5, 0.12], [10.5, -0.05, 10.5, 4, 0.12], [10.5, 4, 16, 4, 0.12],
  ],
  [["Primary bedroom", 3, 3], ["Living room", 7.5, 7], ["Room 1", 13, 2]],
  [
    ["door", 6, 3.2, 0.85, { hinge: "to", opens: "right" }], ["passage", 1.5, 6.5, 1.2], ["door", 10.5, 3, 0.8, { hinge: "from", opens: "left" }], ["window", 13, 7, 5], ["window", 16, 5.5, 2], ["window", 3, 0, 3], ["window", 13, -0.05, 2.4],
    ["window", 0, 3, 1.8], ["door", 0, 8.3, 1, { hinge: "from", opens: "right" }], ["window", 3, 10, 3.2],
  ],
);

export const HOUSES = { flat: FLAT, villa: VILLA, bay: BAY, manor: MANOR, court: COURT };

type Line = [x0: number, z0: number, x1: number, z1: number];
const boxed = (x: number, z: number, w: number, d: number): Line[] => [[x, z, x + w, z], [x + w, z, x + w, z + d], [x + w, z + d, x, z + d], [x, z + d, x, z]];

/** What stands in the last two homes: stairs, counters, columns, shelves, bars across the glass. */
export const THINGS: Partial<Record<keyof typeof HOUSES, Line[]>> = {
  manor: [
    // Treads, the line that shows the way up, and its arrow.
    ...Array.from({ length: 13 }, (_, i): Line => [5.055, 6.9 + i * 0.28, 6.195, 6.9 + i * 0.28]), [5.62, 10.4, 5.62, 7.1], [5.62, 7.1, 5.5, 7.3], [5.62, 7.1, 5.74, 7.3],
    // Counters along two walls and an island.
    [12.075, 0.735, 17.265, 0.735], [17.265, 0.735, 17.265, 3.6], [17.265, 3.6, 17.875, 3.6], ...boxed(13.4, 1.9, 2.4, 1.05), ...boxed(14.4, 0.2, 0.8, 0.45),
    // Shelves and rods in the closets.
    [0.125, 4.55, 2.445, 4.55], [2.555, 4.6, 4.945, 4.6],
    // Columns, a tub with its inner rim, a pocket door, a car.
    ...boxed(6.8, 5.2, 0.3, 0.3), ...boxed(10, 5.2, 0.3, 0.3), ...boxed(0.125, 11.12, 1.6, 0.75), ...boxed(0.2, 11.19, 1.45, 0.61), [5, 11.2, 5, 11.95], ...boxed(13.8, 7.4, 1.9, 4.2),
  ],
  court: [
    ...Array.from({ length: 4 }, (_, i): Line => [11.5 + i, 6.9, 11.5 + i, 7.1]), ...boxed(9, 5.2, 0.35, 0.35), ...boxed(12.5, 5.2, 0.35, 0.35), ...boxed(1.2, 1.4, 1.9, 2.1), ...boxed(3.5, 7.4, 2.2, 0.95),
    // Boards of a deck behind the glass.
    ...Array.from({ length: 12 }, (_, i): Line => [10.6, 7.3 + i * 0.145, 16, 7.3 + i * 0.145]),
  ],
};
