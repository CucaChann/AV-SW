/** Where to stand to see most of a room. */
import type { Room, SavedView } from "../model/types";
import { distance, insetOutline, meetingPoint, minus, toward } from "../plan/geometry";
import type { Point } from "../plan/types";
import { shellOf, type Space } from "./shell";

export type LookAt = Pick<SavedView, "position" | "target" | "fov">;

const EYE = 1.55;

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

/** The whole floor from above, with south at the bottom as on the drawing. */
export function lookOver(room: Room): LookAt {
  const { left, right, top, bottom } = shellOf(room).bounds;
  const [x, z] = [(left + right) / 2, (top + bottom) / 2];
  const across = Math.max(right - left, (bottom - top) * 1.35, 4);
  const fov = 38;
  const away = (across * 0.62) / Math.tan((fov * Math.PI) / 360) / 1.35;
  return { position: [x + away * 0.12, away * 0.86, z + away * 0.56], target: [x, 0.3, z], fov };
}
