/** How far apart fixtures can sit before the light between them drops. */
import { beamTable, sampleTable, type DistributionTable } from "../photometry/distribution";

/** Horizontal light under a fixture, relative to straight below, at `tan` times the mounting height away. */
function share(table: DistributionTable, tan: number, plane: number) {
  const gamma = Math.atan(tan);
  const center = sampleTable(table, 0, 0);
  return center > 0 ? (sampleTable(table, gamma, plane) * Math.cos(gamma) ** 3) / center : 0;
}

function distanceWhere(table: DistributionTable, target: number) {
  let widest = 0;
  // Round fixtures give the same answer in both directions; others get the narrower one.
  const answers = [0, Math.PI / 2].map((plane) => {
    for (let tan = 0.005; tan < 6; tan += 0.005) {
      if (share(table, tan, plane) < target) return tan;
      widest = tan;
    }
    return widest;
  });
  return Math.min(...answers);
}

/**
 * Spacing criterion: the widest spacing, in mounting heights, at which the light
 * midway between two fixtures and in the middle of four still matches the light
 * straight below one of them.
 */
export function spacingCriterion(table: DistributionTable) {
  const betweenTwo = 2 * distanceWhere(table, 0.5);
  const betweenFour = Math.SQRT2 * distanceWhere(table, 0.25);
  return Math.min(betweenTwo, betweenFour);
}

/** The beams general light comes in, degrees: narrower ones land as separate pools, wider ones shine into the eyes. */
const GENERAL = { narrowest: 36, widest: 60 };

/** The narrowest beam for general light that stays even at this spacing, `mounting` above the surface to light; the widest one where none does. */
export function beamFor(spacing: number, mounting: number) {
  let { narrowest: beamDeg } = GENERAL;
  while (beamDeg < GENERAL.widest && spacingCriterion(beamTable({ beamDeg })) * mounting < spacing) beamDeg += 2;
  return beamDeg;
}

/** Width of a beam where it lands, for a surface square to it. */
export const beamWidth = (distance: number, beamDeg: number) => 2 * distance * Math.tan((beamDeg * Math.PI) / 360);
