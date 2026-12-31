/** Made-up floors of rooms of any size and shape, the same one for a number every time. For tests. */
import { startFromPlan } from "../../../model/fromPlan";
import type { StudioDocument } from "../../../model/types";
import { distance, distanceToSegment, shareAlong } from "../../../plan/geometry";
import { OPENINGS } from "../../../plan/openings";
import { placeRooms } from "../../../plan/rooms";
import { planOf, type Drawn } from "../../../plan/testing/planOf";
import type { OpeningKind, PlanDraft, PlanOpening, Point } from "../../../plan/types";
import { seededNumbers } from "../../../scene/meshBuilder";

const NAMES = [
  "Living room", "Great room", "Family room", "Living room, kitchen", "Living / dining", "Kitchen", "Kitchen", "Kitchen & dining", "Dining room", "Breakfast nook",
  "Primary bedroom", "Bedroom 1", "Bedroom 2", "Guest bedroom", "Bath", "Primary bath", "Powder room", "Walk-in closet", "Closet", "Study", "Office", "Hall", "Foyer", "Laundry", "Pantry",
];

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * A grid of rooms with walls of different thickness. Some rooms are joined to
 * an L, some corners are cut, and in some rooms a wall stands free. Doors and
 * windows are anywhere they fit, also right in corners.
 */
export function madeUpHome(seed: number): StudioDocument {
  const random = seededNumbers(`home ${seed}`);
  const between = (low: number, high: number) => low + random() * (high - low);
  const chance = (share: number) => random() < share;
  const pick = <T,>(from: readonly T[]) => from[Math.floor(random() * from.length)];
  const line = (count: number) => Array.from({ length: count }).reduce<number[]>((all) => [...all, round(all[all.length - 1] + (chance(0.15) ? between(1.1, 1.9) : between(2.2, 7.6)))], [0]);
  const [xs, zs] = [line(2 + Math.floor(random() * 2)), line(2 + Math.floor(random() * 2))];
  const [across, down] = [xs.length - 1, zs.length - 1];
  const [outside, inside] = [pick([0.2, 0.3]), pick([0.1, 0.12, 0.15])];

  type Side = { from: Point; to: Point; out: boolean };
  const sides: Side[] = [];
  const walls: Drawn[] = [];
  // A cut corner of the whole floor.
  const cut = chance(0.5) ? round(between(0.6, Math.min(xs[1], zs[1]) * 0.6)) : 0;
  const add = (from: Point, to: Point, out: boolean, open = false) => {
    walls.push([...from, ...to, open ? "open" : out ? outside : inside]);
    if (!open) sides.push({ from, to, out });
  };
  for (let j = 0; j <= down; j += 1) {
    for (let i = 0; i < across; i += 1) {
      const out = j === 0 || j === down;
      add([i === 0 && j === 0 ? cut : xs[i], zs[j]], [xs[i + 1], zs[j]], out, !out && chance(0.14));
    }
  }
  for (let i = 0; i <= across; i += 1) {
    for (let j = 0; j < down; j += 1) {
      const out = i === 0 || i === across;
      add([xs[i], i === 0 && j === 0 ? cut : zs[j]], [xs[i], zs[j + 1]], out, !out && chance(0.14));
    }
  }
  if (cut > 0) add([0, cut], [cut, 0], true);
  const rooms = xs.slice(1).flatMap((x, i) => zs.slice(1).map((z, j) => ({ x: (x + xs[i]) / 2, z: (z + zs[j]) / 2, w: x - xs[i], d: z - zs[j] })));
  for (const { x, z, w, d } of rooms) {
    if (Math.min(w, d) < 5.2 || !chance(0.4)) continue;
    const half = between(0.6, 1.2);
    walls.push([round(x - half), round(z + 0.4), round(x + half), round(z + 0.4), pick([0.3, 0.5])]);
  }

  const plan = planOf(walls);
  const named = placeRooms({ ...plan, rooms: rooms.map(({ x, z }, i) => ({ id: `r${i}`, name: pick(NAMES), x: round(x), z: round(z - 0.3) })) }).plan;
  const places = new Map(named.corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  const openings: PlanOpening[] = [];
  const open = (kind: OpeningKind, { from, to }: Side, at: number, width: number, more: Partial<PlanOpening> = {}) => {
    const share = at / distance(from, to);
    const middle: Point = [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];
    const wall = named.walls.find((one) => !one.open && distanceToSegment(places.get(one.from)!, places.get(one.to)!, middle) < 0.005);
    if (!wall) return;
    const [a, b] = [places.get(wall.from)!, places.get(wall.to)!];
    openings.push({ id: `o${openings.length}`, wallId: wall.id, kind, at: shareAlong(a, b, middle) * distance(a, b), sill: OPENINGS[kind].sill, head: OPENINGS[kind].head, width, ...more });
  };
  const hinged = () => ({ hinge: pick(["from", "to"] as const), opens: pick(["left", "right"] as const) });
  for (const side of sides) {
    const length = distance(side.from, side.to);
    // Clear of the walls at both ends.
    const place = (width: number) => (length < width + 0.6 ? null : between(width / 2 + 0.3, length - width / 2 - 0.3));
    if (side.out) {
      if (chance(0.25)) continue;
      const kind = pick(["window", "window", "window", "sliding-door", "door"] as const);
      const width = kind === "door" ? 0.95 : Math.min(length - 0.7, between(0.7, kind === "window" ? 3.4 : 4.4));
      const at = width >= 0.6 ? place(width) : null;
      if (at !== null) open(kind, side, at, width, kind === "door" ? hinged() : kind === "window" && chance(0.3) ? { sill: pick([0.1, 0.9, 1.2]) } : {});
      continue;
    }
    if (chance(0.12)) continue;
    const kind = pick(["door", "door", "door", "double-door", "passage", "passage"] as const);
    const width = kind === "door" ? between(0.7, 0.95) : kind === "double-door" ? between(1.2, 1.7) : between(0.8, 2.6);
    const at = place(Math.min(width, length - 0.7));
    if (at !== null && length > 1.4) open(kind, side, at, Math.min(width, length - 0.7), hinged());
  }
  const draft: PlanDraft = { plan: named, openings };
  return startFromPlan(draft, { name: `Home ${seed}`, height: round(between(2.45, 3.7)) });
}
