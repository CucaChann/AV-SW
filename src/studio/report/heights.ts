/** Where the lights of a schedule sit and how high they hang, in the words that whoever mounts them needs. */
import { extentOf, lineOf } from "../catalog/bodies";
import { FORMS } from "../catalog/forms";
import type { ResolvedProduct } from "../catalog/resolve";
import { dropOf } from "../light/assemble";
import { cableLength, type Cable } from "../model/hanging";
import { onCeiling } from "../model/placement";
import type { Fixture, Room, Vec3 } from "../model/types";
import { formatLength, type UnitSystem } from "../model/units";

type Line = { start: Vec3; cables: Cable[]; product: Pick<ResolvedProduct, "family" | "option"> };
type Hung = { fixture: Fixture; product: Pick<ResolvedProduct, "family" | "option"> };

/** Lowest point of a pendant above the floor, metres. */
export const lowerEdge = ({ fixture, product }: Hung) => fixture.position[1] - dropOf(fixture, product) - extentOf(product).below;

/** The same of a line of light on cables. */
export const lineEdge = ({ start, product }: Line) => start[1] - lineOf(product).before;

/** Cable or stem of a pendant from the ceiling to the light, metres. */
export const hangingLength = ({ fixture, product }: Hung) => dropOf(fixture, product) - extentOf(product).above;

/** A stem this much off the listed length can still be meant by it, metres. */
const NEAR = 0.013;

/** The listed stem that comes closest to how a pendant hangs, when it isn't that one already. Null where any length can be ordered. */
export function closestStem(hung: Hung): number | null {
  const { stems } = hung.product.option;
  if (!stems) return null;
  const now = hangingLength(hung);
  const closest = stems.lengths.reduce((best, length) => (Math.abs(length - now) < Math.abs(best - now) ? length : best));
  return Math.abs(closest - now) <= NEAR ? null : closest;
}

/** "Hangs on 3' 2" to 4' 1" of cable, lower edge 2' 11" above the floor", under a ceiling that isn't level. */
export function lineMountingText(line: Line, units: UnitSystem): string {
  const longest = formatLength(cableLength(line.cables), units);
  const shortest = formatLength(Math.min(...line.cables.map((cable) => cableLength([cable]))), units);
  return `Hangs on ${shortest === longest ? "" : `${shortest} to `}${longest} of cable, lower edge ${formatLength(lineEdge(line), units)} above the floor`;
}

/** "Hangs on 2' 4" of cable, lower edge 6' 11" above the floor". */
export function mountingText(hung: Hung, room: Room, units: UnitSystem): string {
  const { fixture, product } = hung;
  const { form, hangsOn } = product.option;
  const { sits, builtIn } = FORMS[form];
  const y = fixture.position[1];
  const length = (metres: number) => formatLength(metres, units);
  switch (fixture.mount) {
    case "pendant":
      return `${sits} on ${length(hangingLength(hung))} of ${hangsOn ?? "cable"}, lower edge ${length(lowerEdge(hung))} above the floor`;
    case "wall":
      return `${sits}, middle ${length(y)} above the floor`;
    case "floor":
      if (form === "in-ground") return sits;
      return y > 0.02 ? `${sits} ${length(y)} above the floor` : `${sits} on the floor`;
    case "ceiling":
      if (onCeiling(room, fixture.position)) return sits;
      // Under a cabinet or a shelf.
      return `${builtIn ? "Recessed" : "Surface mounted"}, ${length(y)} above the floor`;
  }
}
