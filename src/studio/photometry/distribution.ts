/**
 * Light distributions: luminous intensity (candela) per direction.
 *
 * Directions are given in the luminaire's own frame:
 *   gamma  angle from the aim axis (0 = straight out of the fixture)
 *   c      angle around the axis; c = 0 is the fixture's "front"
 *          (toward the wall for a wall washer, along the run for linear light)
 *
 * Tables are normalized to 1 lumen, so one table serves every lumen package
 * that shares a beam shape.
 */

const LN2 = Math.LN2;
const RAD = Math.PI / 180;

export type DistributionTable = {
  /** Intervals from gamma 0 to 180 degrees. */
  gammaSteps: number;
  /** Planes around the axis, evenly spaced; 1 = rotationally symmetric. */
  cPlanes: number;
  /** cPlanes rows of (gammaSteps + 1) candela values, for 1 lumen in total. */
  cdPerLumen: Float32Array;
  /** Largest value in the table (cd per lumen). */
  peak: number;
  /** Beyond this gamma (radians) the table is zero; lets the solver skip work. */
  cutoff: number;
};

export type IntensityFunction = (gammaRad: number, cRad: number) => number;

/** Lumens in a table: the integral of intensity over the sphere. */
export function tableLumens(table: Pick<DistributionTable, "gammaSteps" | "cPlanes" | "cdPerLumen">) {
  const { gammaSteps, cPlanes, cdPerLumen } = table;
  const step = Math.PI / gammaSteps;
  let total = 0;
  for (let c = 0; c < cPlanes; c += 1) {
    const row = c * (gammaSteps + 1);
    for (let g = 0; g < gammaSteps; g += 1) {
      const solidAngle = (Math.cos(g * step) - Math.cos((g + 1) * step)) * ((2 * Math.PI) / cPlanes);
      total += ((cdPerLumen[row + g] + cdPerLumen[row + g + 1]) / 2) * solidAngle;
    }
  }
  return total;
}

/** Samples a function into a table and scales it to exactly 1 lumen. */
export function buildTable(intensity: IntensityFunction, cPlanes = 1, gammaSteps = 360): DistributionTable {
  const cdPerLumen = new Float32Array(cPlanes * (gammaSteps + 1));
  for (let c = 0; c < cPlanes; c += 1) {
    for (let g = 0; g <= gammaSteps; g += 1) {
      const value = intensity((g / gammaSteps) * Math.PI, (c / cPlanes) * 2 * Math.PI);
      cdPerLumen[c * (gammaSteps + 1) + g] = Number.isFinite(value) ? Math.max(0, value) : 0;
    }
  }
  const lumens = tableLumens({ gammaSteps, cPlanes, cdPerLumen });
  if (!(lumens > 0)) throw new RangeError("A light distribution must emit light in some direction.");

  let peak = 0;
  for (let i = 0; i < cdPerLumen.length; i += 1) {
    cdPerLumen[i] /= lumens;
    if (cdPerLumen[i] > peak) peak = cdPerLumen[i];
  }
  let last = 0;
  for (let c = 0; c < cPlanes; c += 1) {
    for (let g = gammaSteps; g > last; g -= 1) {
      if (cdPerLumen[c * (gammaSteps + 1) + g] > peak * 1e-4) {
        last = g;
        break;
      }
    }
  }
  return {
    gammaSteps,
    cPlanes,
    cdPerLumen,
    peak,
    cutoff: Math.min(Math.PI, ((last + 1) / gammaSteps) * Math.PI),
  };
}

/** Candela per lumen in a direction, interpolated between table entries. */
export function sampleTable(table: DistributionTable, gammaRad: number, cRad: number) {
  const { gammaSteps, cPlanes, cdPerLumen } = table;
  const g = Math.min(gammaSteps, Math.max(0, (gammaRad / Math.PI) * gammaSteps));
  const g0 = Math.min(gammaSteps - 1, Math.floor(g));
  const gt = g - g0;
  const width = gammaSteps + 1;
  if (cPlanes === 1) return cdPerLumen[g0] * (1 - gt) + cdPerLumen[g0 + 1] * gt;

  const turns = cRad / (2 * Math.PI);
  const c = (turns - Math.floor(turns)) * cPlanes;
  const c0 = Math.floor(c) % cPlanes;
  const c1 = (c0 + 1) % cPlanes;
  const ct = c - Math.floor(c);
  const a = cdPerLumen[c0 * width + g0] * (1 - gt) + cdPerLumen[c0 * width + g0 + 1] * gt;
  const b = cdPerLumen[c1 * width + g0] * (1 - gt) + cdPerLumen[c1 * width + g0 + 1] * gt;
  return a * (1 - ct) + b * ct;
}

export type BeamInput = {
  /** Full angle where intensity falls to half of the center (published "beam angle"). */
  beamDeg: number;
  /** Full angle where intensity falls to 10% (published "field angle"), when known. */
  fieldDeg?: number;
  /** Published center-beam candela and the lumens it belongs to, when known. */
  centerBeamCd?: number;
  lumens?: number;
};

function superGaussian(beamDeg: number, exponent: number): IntensityFunction {
  const half = (beamDeg / 2) * RAD;
  return (gamma) => {
    if (gamma >= Math.PI / 2) return 0;
    // Recessed fixtures cannot throw light above their own ceiling plane.
    const horizon = Math.min(1, (Math.PI / 2 - gamma) / (10 * RAD));
    return Math.exp(-LN2 * (gamma / half) ** exponent) * horizon;
  };
}

/**
 * Edge steepness of the beam. Two published numbers fix it: the field angle
 * directly, or center-beam candela together with lumens. With neither, a
 * Gaussian beam (exponent 2, field about 1.8 x beam) is the usual shape of LED
 * downlight optics.
 */
export function beamExponent({ beamDeg, fieldDeg, centerBeamCd, lumens }: BeamInput) {
  if (fieldDeg && fieldDeg > beamDeg * 1.05) {
    return Math.min(8, Math.max(0.7, Math.log(Math.log2(10)) / Math.log(fieldDeg / beamDeg)));
  }
  if (centerBeamCd && lumens) {
    const target = centerBeamCd / lumens;
    let low = 0.7;
    let high = 8;
    for (let i = 0; i < 40; i += 1) {
      const middle = (low + high) / 2;
      const center = buildTable(superGaussian(beamDeg, middle)).cdPerLumen[0];
      // Steeper beams waste less light outside the beam, so the center is brighter.
      if (center < target) low = middle;
      else high = middle;
    }
    return (low + high) / 2;
  }
  return 2;
}

/** Round beam from catalog numbers. An approximation until an IES file is loaded. */
export function beamTable(input: BeamInput): DistributionTable {
  const beamDeg = Math.min(170, Math.max(4, input.beamDeg));
  if (beamDeg > 90) {
    // Wide sources follow a cosine power law; 120 degrees is a plain Lambertian emitter.
    const power = Math.log(0.5) / Math.log(Math.cos((beamDeg / 2) * RAD));
    return buildTable((gamma) => (gamma < Math.PI / 2 ? Math.cos(gamma) ** power : 0));
  }
  return buildTable(superGaussian(beamDeg, beamExponent({ ...input, beamDeg })), 1, 720);
}

export type WallWashShape = {
  /** Angle of the brightest direction from straight down, toward the wall. */
  peakDeg: number;
  /** Half-width of the beam below the peak (toward the floor) and above it (toward the ceiling). */
  lowerHalfDeg: number;
  upperHalfDeg: number;
  /** Half-width along the wall. */
  lateralHalfDeg: number;
};

/** Typical recessed wall washer; replace with the fixture's IES file for final numbers. */
export const TYPICAL_WALL_WASH: WallWashShape = {
  peakDeg: 28,
  lowerHalfDeg: 24,
  upperHalfDeg: 26,
  lateralHalfDeg: 34,
};

/** Asymmetric distribution; c = 0 points at the wall. */
export function wallWashTable(shape: WallWashShape = TYPICAL_WALL_WASH): DistributionTable {
  return buildTable(
    (gamma, c) => {
      if (gamma >= Math.PI / 2) return 0;
      const down = Math.cos(gamma);
      const toWall = Math.sin(gamma) * Math.cos(c);
      const along = Math.sin(gamma) * Math.sin(c);
      const tilt = Math.atan2(toWall, down) / RAD - shape.peakDeg;
      const lateral = Math.asin(Math.min(1, Math.abs(along))) / RAD;
      const half = tilt > 0 ? shape.upperHalfDeg : shape.lowerHalfDeg;
      const horizon = Math.min(1, (Math.PI / 2 - gamma) / (12 * RAD));
      return (
        Math.exp(-LN2 * (tilt / half) ** 2) * Math.exp(-LN2 * (lateral / shape.lateralHalfDeg) ** 2) * horizon
      );
    },
    48,
    180,
  );
}

/** Flat diffuse emitter: frosted linear lenses, luminous panels, windows. */
export function lambertTable(): DistributionTable {
  return buildTable((gamma) => Math.max(0, Math.cos(gamma)));
}

/**
 * Linear light with a lens: `acrossDeg` is the published beam across the run;
 * along the run light spreads like any flat strip. c = 0 runs along the fixture.
 * `tiltDeg` leans the beam to the side (asymmetric optics), toward c = 90.
 */
export function linearOpticTable(acrossDeg: number, tiltDeg = 0): DistributionTable {
  const half = (Math.min(170, Math.max(4, acrossDeg)) / 2) * RAD;
  return buildTable(
    (gamma, c) => {
      if (gamma >= Math.PI / 2) return 0;
      const across = Math.atan2(Math.sin(gamma) * Math.sin(c), Math.cos(gamma)) - tiltDeg * RAD;
      const along = Math.asin(Math.min(1, Math.abs(Math.sin(gamma) * Math.cos(c))));
      return Math.exp(-LN2 * (across / half) ** 2) * Math.cos(along);
    },
    72,
    180,
  );
}

/** Bare glowing globe. */
export function omniTable(): DistributionTable {
  return buildTable(() => 1);
}

/** Fabric shade on a table or floor lamp: open top and bottom, soft glow through the sides. */
export function shadeTable(): DistributionTable {
  return buildTable((gamma) => {
    const elevation = Math.abs(gamma - Math.PI / 2) / RAD;
    return elevation > 52 ? 1 : 0.22 + 0.78 * Math.max(0, (elevation - 40) / 12);
  });
}

/** Full angle at which intensity drops to `fraction` of the center, in the c = 0 / 180 plane. */
export function angleAtFraction(table: DistributionTable, fraction: number) {
  const center = sampleTable(table, 0, 0);
  if (!(center > 0)) return null;
  const steps = 1800;
  for (let i = 1; i <= steps; i += 1) {
    const gamma = (i / steps) * Math.PI;
    if (sampleTable(table, gamma, 0) <= center * fraction) return (2 * gamma) / RAD;
  }
  return null;
}
