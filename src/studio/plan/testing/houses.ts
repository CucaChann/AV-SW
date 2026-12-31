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

export const HOUSES = { flat: FLAT, villa: VILLA, bay: BAY };
