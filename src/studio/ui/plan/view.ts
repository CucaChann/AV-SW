/** Which part of a plan or a drawing is on the screen. */
import type { Bounds } from "../../plan/geometry";
import type { Point } from "../../plan/types";

/** Pixels for one unit, and where the place 0, 0 is on the screen. */
export type View = { scale: number; x: number; y: number };
export type Size = { width: number; height: number };
/** Smallest and largest scale. */
export type Zoom = { least: number; most: number };

const held = (scale: number, { least, most }: Zoom) => Math.min(most, Math.max(least, scale));

export const onScreen = ({ scale, x, y }: View, p: Point): Point => [p[0] * scale + x, p[1] * scale + y];
export const fromScreen = ({ scale, x, y }: View, p: Point): Point => [(p[0] - x) / scale, (p[1] - y) / scale];

/** Larger or smaller around a place on the screen, which stays where it is. */
export function zoomAt(view: View, at: Point, factor: number, zoom: Zoom): View {
  const scale = held(view.scale * factor, zoom);
  const [x, y] = fromScreen(view, at);
  return { scale, x: at[0] - x * scale, y: at[1] - y * scale };
}

/** Two fingers: what was between them stays between them. */
export function pinched(view: View, [a, b]: [Point, Point], [c, d]: [Point, Point], zoom: Zoom): View {
  const apart = (p: Point, q: Point) => Math.max(1, Math.hypot(p[0] - q[0], p[1] - q[1]));
  const middle = (p: Point, q: Point): Point => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const [x, y] = fromScreen(view, middle(a, b));
  const scale = held((view.scale * apart(c, d)) / apart(a, b), zoom);
  const now = middle(c, d);
  return { scale, x: now[0] - x * scale, y: now[1] - y * scale };
}

/** Everything in sight, with some room around it. */
export function fitView({ left, top, right, bottom }: Bounds, { width, height }: Size, margin: number, zoom: Zoom): View {
  const scale = held(Math.min((width - margin * 2) / Math.max(1e-6, right - left), (height - margin * 2) / Math.max(1e-6, bottom - top)), zoom);
  return { scale, x: width / 2 - ((left + right) / 2) * scale, y: height / 2 - ((top + bottom) / 2) * scale };
}
