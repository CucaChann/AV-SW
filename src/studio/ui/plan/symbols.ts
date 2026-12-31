/** How doors and windows look on a plan. Metres. */
import { along, inward, toward } from "../../plan/geometry";
import type { PlanOpening, Point } from "../../plan/types";

export type Symbol = {
  /** The gap in the wall. */
  gap: Point[];
  /** Ends of the opening at the middle of the wall, the wall's first corner first. */
  from: Point;
  to: Point;
  /** Lines and arcs, as an SVG path. */
  path: string;
  /** Where doors swing over the floor. */
  swing: string;
};

const say = ([x, z]: Point) => `${x.toFixed(4)} ${z.toFixed(4)}`;
export const lineOf = (points: readonly Point[], closed = false) => (points.length > 0 ? `M${points.map(say).join("L")}${closed ? "Z" : ""}` : "");

export function symbolOf(opening: PlanOpening, [a, b]: readonly [Point, Point], thickness: number): Symbol {
  const { kind, at, width, hinge, opens } = opening;
  const d = toward(a, b);
  const across = inward(d);
  const half = thickness / 2;
  const [from, to] = [along(a, d, at - width / 2), along(a, d, at + width / 2)];
  const side = (p: Point, depth: number) => along(p, across, depth);
  const gap = [side(from, -half), side(to, -half), side(to, half), side(from, half)];
  const jambs = `${lineOf([gap[0], gap[3]])}${lineOf([gap[1], gap[2]])}`;
  const faces = (depth: number) => lineOf([side(from, depth), side(to, depth)]);

  if (kind === "window") return { gap, from, to, path: `${jambs}${faces(-half)}${faces(0)}${faces(half)}`, swing: "" };
  if (kind === "passage") return { gap, from, to, path: jambs, swing: "" };
  // One panel along the inside of the wall, as thick as such doors are.
  if (kind === "garage-door") return { gap, from, to, path: `${jambs}${faces(-0.025)}${faces(0.025)}`, swing: "" };
  if (kind === "sliding-door") {
    const middle = along(a, d, at);
    const [near, far] = [-half / 3, half / 3];
    return { gap, from, to, path: `${jambs}${lineOf([side(from, near), side(along(middle, d, 0.04), near)])}${lineOf([side(along(middle, d, -0.04), far), side(to, far)])}`, swing: "" };
  }
  const out: Point = opens === "left" ? [-across[0], -across[1]] : across;
  const back: Point = [-d[0], -d[1]];
  const leaves: Array<[pivot: Point, closed: Point, length: number]> = kind === "double-door" ? [[from, d, width / 2], [to, back, width / 2]] : hinge === "to" ? [[to, back, width]] : [[from, d, width]];
  let path = jambs;
  let swing = "";
  for (const [pivot, closed, length] of leaves) {
    const foot = along(pivot, out, half);
    const open = along(foot, out, length);
    const shut = along(foot, closed, length);
    // The quarter circle runs clockwise or not, depending on the side the door opens to.
    const sweep = closed[0] * out[1] - closed[1] * out[0] < 0 ? 1 : 0;
    const arc = `A${length.toFixed(4)} ${length.toFixed(4)} 0 0 ${sweep} ${say(shut)}`;
    path += `${lineOf([foot, open])}M${say(open)}${arc}`;
    swing += `M${say(foot)}L${say(open)}${arc}Z`;
  }
  return { gap, from, to, path, swing };
}
