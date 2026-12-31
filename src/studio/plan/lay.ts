/** Lays a drawing under a plan: which place on the sheet is which place in the building. */
import type { Sheet } from "./read/types";
import type { PlanUnderlay, Point } from "./types";

export type Laid = {
  /** Metres for one unit of the sheet. */
  meters: number;
  /** The place on the sheet, in its own units, that is x = z = 0 in the plan. */
  origin: Point;
  /** Degrees the sheet is turned clockwise around that place, so that its main walls run along x and z. */
  turn: number;
};

const turned = ([x, y]: Point, degrees: number): Point => {
  if (degrees === 0) return [x, y];
  const angle = (degrees * Math.PI) / 180;
  return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
};

export const toPlan = ({ meters, origin, turn }: Laid) => ([x, y]: Point): Point => turned([(x - origin[0]) * meters, (y - origin[1]) * meters], turn);

export const toSheet = ({ meters, origin, turn }: Laid) => (p: Point): Point => {
  const [x, y] = turned(p, -turn);
  return [x / meters + origin[0], y / meters + origin[1]];
};

/** The sheet's picture in its place under the plan. */
export function underlayOf({ name, bounds, picture }: Pick<Sheet, "name" | "bounds" | "picture">, laid: Laid): PlanUnderlay | undefined {
  if (!picture) return undefined;
  const [x, z] = toPlan(laid)([(bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2]);
  return { name, image: picture.image, x, z, width: (bounds.right - bounds.left) * laid.meters, depth: (bounds.bottom - bounds.top) * laid.meters, turn: laid.turn };
}
