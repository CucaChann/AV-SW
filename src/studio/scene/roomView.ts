/** Where to stand to see most of a room. */
import type { Room, SavedView, Vec3 } from "../model/types";
import { distance, insetOutline, meetingPoint, minus, toward } from "../plan/geometry";
import type { Point } from "../plan/types";
import { roomTop } from "./frames";
import { shellOf, type Space } from "./shell";

export type LookAt = Pick<SavedView, "position" | "target" | "fov">;

const EYE = 1.55;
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

/** From near a wall across the middle of the room, as far as it goes. */
export function lookInto({ outline, holes, middle, height }: Space): LookAt {
  const inside = insetOutline(outline, 0.45) ?? insetOutline(outline, 0.2) ?? [middle];
  const around = inside.flatMap((a, i) => {
    const b = inside[(i + 1) % inside.length];
    return [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Point];
  });
  const open = around.filter((p) => distance(p, middle) > 0.3 && sees([outline, ...holes], p, middle));
  const from = open.reduce<Point | null>((best, p) => (!best || distance(p, middle) > distance(best, middle) + 1e-6 ? p : best), null) ?? [middle[0], middle[1] + 0.5];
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
