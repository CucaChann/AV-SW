/** Where to stand to see most of a room. */
import { isOpening } from "../model/fromPlan";
import { elementSize } from "../model/placement";
import type { Room, SavedView, StudioDocument, Vec3 } from "../model/types";
import { along, depthInside, distance, inward, isInside, meetingPoint, minus, toward } from "../plan/geometry";
import type { Point } from "../plan/types";
import { doorwaysOf, type Doorway } from "./doorways";
import { elementFrame, roomTop } from "./frames";
import { roomOf } from "./roomOf";
import { openSpace, shellOf, type Space } from "./shell";

export type LookAt = Pick<SavedView, "position" | "target" | "fov">;

const EYE = 1.55;
/** A camera at eye level looks over what is lower and under what hangs higher, metres. */
const IN_VIEW = { from: 1.25, to: 1.85 };
/** So far ahead nothing should stand in most of these directions, degrees to the left and right of straight ahead. */
const STEP = 1;
const GLANCES = [-36, -24, -12, 0, 12, 24, 36];
const MOST = 5;
/** The view from above turns around a place this high, metres. */
const TARGET = 0.3;

/** Whether nothing of the room's outline stands between two places in it. */
function sees(outlines: Point[][], from: Point, to: Point) {
  const d = toward(from, to);
  const far = distance(from, to);
  return !outlines.some((outline) =>
    outline.some((a, i) => {
      const b = outline[(i + 1) % outline.length];
      const at = meetingPoint(from, d, a, toward(a, b));
      if (!at) return false;
      const along = (p: Point, q: Point) => minus(at, p)[0] * toward(p, q)[0] + minus(at, p)[1] * toward(p, q)[1];
      return along(from, to) > 0.01 && along(from, to) < far - 0.01 && along(a, b) > -0.001 && along(a, b) < distance(a, b) + 0.001;
    }),
  );
}

type Home = Pick<StudioDocument, "room" | "elements">;

/** The floor that doors which stand open have swung over and tall pieces stand on, in a room and what it is open to. */
function tallIn({ room, elements }: Home, space: Space, doorways: Doorway[]): Point[][] {
  const near = new Set(openSpace(room, space).map(({ id }) => id));
  // One that leads outdoors stays closed.
  const open = new Set(elements.filter(({ params }) => params.open > 0).map(({ id }) => id));
  const swings = doorways.filter(({ id, to, spaceId, swing }) => open.has(id) && to !== null && near.has(spaceId) && swing.length > 0).map(({ swing }) => swing);
  const pieces = elements.filter((element) => !isOpening(element) && near.has(roomOf(room, element).id)).flatMap((element) => {
    const { width, height, depth } = elementSize(element, room);
    const { origin, x, z } = elementFrame(room, element);
    const bottom = element.ceiling ? origin[1] - height : origin[1];
    if (bottom > IN_VIEW.to || bottom + height < IN_VIEW.from) return [];
    const at = (right: number, front: number): Point => [origin[0] + x[0] * right + z[0] * front, origin[2] + x[2] * right + z[2] * front];
    const back = element.wall ? 0 : -depth / 2;
    return [[at(-width / 2, back), at(width / 2, back), at(width / 2, back + depth), at(-width / 2, back + depth)]];
  });
  return [...swings, ...pieces];
}

/** In how many directions around the one to `middle` the first step is free; more than most of them make no difference. */
function clearance(tall: Point[][], from: Point, middle: Point) {
  if (tall.some((outline) => isInside(outline, from))) return 0;
  const [x, z] = toward(from, middle);
  const free = GLANCES.filter((degrees) => {
    const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
    return sees(tall, from, along(from, [x * c - z * s, x * s + z * c], STEP));
  });
  return Math.min(MOST, free.length);
}

/** Places so far from the walls of a room, in its corners and along them. */
function besideWalls({ outline, holes }: Space, by: number): Point[] {
  const places = outline.flatMap((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const [d, length] = [toward(a, b), distance(a, b)];
    return [by, length / 4, length / 2, (length * 3) / 4, length - by].map((t) => along(along(a, d, t), inward(d), by));
  });
  return places.filter((p) => depthInside(outline, holes, p) > by - 0.01);
}

/**
 * From near a wall across the middle of the room, as far as it goes, and not
 * from behind a door that stands open. A closet with no place left to stand in
 * is looked into from in front of its door.
 */
export function lookInto(home: Home, space: Space): LookAt {
  const { outline, holes, middle, height } = space;
  const doorways = doorwaysOf(home);
  const tall = tallIn(home, space, doorways);
  let best: { from: Point; clear: number; far: number; by: number } | null = null;
  for (const by of [0.45, 0.2]) {
    for (const from of besideWalls(space, by)) {
      const far = distance(from, middle);
      if (far <= 0.3 || !sees([outline, ...holes], from, middle)) continue;
      const clear = clearance(tall, from, middle);
      if (!best || clear > best.clear || (clear === best.clear && by === best.by && far > best.far + 1e-6)) best = { from, clear, far, by };
    }
  }
  const door = best?.clear ? undefined : doorways.find(({ to, floor }) => to === space.id && floor.length > 0);
  const from: Point = door ? along(door.floor[2], minus(door.floor[3], door.floor[2]), 0.5) : (best?.from ?? [middle[0], middle[1] + 0.5]);
  const eye = Math.min(EYE, height - 0.4);
  const d = toward(from, middle);
  // Past the middle, a little down: more floor than ceiling.
  const ahead = distance(from, middle) + 1;
  return { position: [from[0], eye, from[1]], target: [from[0] + d[0] * ahead, eye - 0.22, from[1] + d[1] * ahead], fov: 62 };
}

/** What a camera shows from top to bottom, degrees: a narrow picture gets a wider lens, or a room wouldn't fit across. */
export const lensFor = (fov: number, aspect: number) =>
  aspect < 1 ? Math.min(84, (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * Math.min(1.7, 1 / aspect ** 0.7)) * 180) / Math.PI) : fov;

/** From where the whole floor is seen from above: south, and a little from the east. */
const ABOVE = [0.12, 0.86, 0.56].map((value, _, all) => value / Math.hypot(...all)) as Vec3;
/** How much of the picture the home may take; the rest is for the buttons around it. */
const FILLS = { across: 0.94, down: 0.84 };

/** The whole floor from above, with south at the bottom as on the drawing. `aspect` is the shape of the picture, width by height. */
export function lookOver(room: Room, aspect = 1.6): LookAt {
  const { left, right, top, bottom } = shellOf(room).bounds;
  const [x, z] = [(left + right) / 2, (top + bottom) / 2];
  const fov = 38;
  const steep = Math.tan((lensFor(fov, aspect) * Math.PI) / 360);
  // The camera's right and up when it looks down along ABOVE.
  const flat = Math.hypot(ABOVE[0], ABOVE[2]);
  const across: Vec3 = [ABOVE[2] / flat, 0, -ABOVE[0] / flat];
  const up: Vec3 = [-ABOVE[1] * (ABOVE[0] / flat), flat, -ABOVE[1] * (ABOVE[2] / flat)];
  const on = (axis: Vec3, p: Vec3) => axis[0] * p[0] + axis[1] * p[1] + axis[2] * p[2];
  const corners = [left, right].flatMap((px) => [top, bottom].flatMap((pz) => [0, roomTop(room)].map((y): Vec3 => [px - x, y - TARGET, pz - z])));
  const away = Math.max(4, ...corners.map((p) => on(ABOVE, p) + Math.max(Math.abs(on(across, p)) / (steep * aspect * FILLS.across), Math.abs(on(up, p)) / (steep * FILLS.down))));
  return { position: [x + ABOVE[0] * away, TARGET + ABOVE[1] * away, z + ABOVE[2] * away], target: [x, TARGET, z], fov };
}
