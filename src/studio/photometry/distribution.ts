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

/**
 * A beam as measured: standard numbers any IES viewer shows, enough to rebuild
 * the light closely without shipping the maker's file.
 *
 * Angles are in degrees from the brightest direction. "Front" is the side the
 * light leans toward: the wall for a wall washer, one side of a linear run.
 */
export type MeasuredBeam = {
  /** Brightest direction, from the aim axis toward the front. 0 when the light doesn't lean. */
  peakDeg: number;
  /** Candela in that direction for each lumen the fixture gives. */
  peakCdPerLumen: number;
  /** To half the peak: back across the axis, and on toward the front. */
  half: [number, number];
  /** To a tenth of the peak, the same two ways. */
  tenth: [number, number];
  /** The same at right angles to the lean (along the run, for linear light). */
  sideHalf: number;
  sideTenth: number;
};

/**
 * Planes for a run's table, from the narrowest beam across it. A narrow lens throws a blade of light:
 * far along the run it is only a degree or two of turn wide, and coarse planes would make it too wide.
 */
const planesAcross = (beamDeg: number) => (beamDeg < 25 ? 360 : beamDeg < 45 ? 180 : 72);

/** How intensity falls away from the peak, from the angles where it reaches 50% and 10%. */
function falloff(halfDeg: number, tenthDeg: number): (degrees: number) => number {
  const half = Math.min(89, Math.max(1, halfDeg));
  // Diffuse light follows a cosine power; its 10% angle gives it away.
  const power = Math.log(0.5) / Math.log(Math.cos(half * RAD));
  const cosineTenth = Math.acos(0.1 ** (1 / power)) / RAD;
  if (half > 35 && Math.abs(Math.min(90, tenthDeg) - cosineTenth) < 6) {
    return (degrees) => (degrees < 90 ? Math.cos(degrees * RAD) ** power : 0);
  }
  const exponent =
    tenthDeg > half * 1.03 ? Math.min(12, Math.max(0.7, Math.log(Math.log2(10)) / Math.log(tenthDeg / half))) : 12;
  return (degrees) => Math.exp(-LN2 * (degrees / half) ** exponent);
}

/**
 * Rebuilds a measured beam. `linear` turns it so c = 0 runs along the fixture and it leans toward c = 90.
 * What hangs and is still bright to its sides is a glowing body, which also lights the ceiling.
 */
export function measuredTable(beam: MeasuredBeam, linear = false, hangs = false): DistributionTable {
  const glows = hangs && beam.peakDeg === 0 && Math.min(...beam.tenth) > 100;
  // In a glow the beam itself ends sooner than the light does.
  const [back, front] = [0, 1].map((way) => falloff(beam.half[way], glows ? beam.half[way] * 1.82 : beam.tenth[way]));
  const side = falloff(beam.sideHalf, beam.sideTenth);
  const round =
    !linear &&
    beam.peakDeg === 0 &&
    beam.half[0] === beam.half[1] &&
    beam.half[0] === beam.sideHalf &&
    beam.tenth[0] === beam.sideTenth;
  const turned = (c: number) => (linear ? c - Math.PI / 2 : c);
  const beside: IntensityFunction = (gamma, c) => side(Math.asin(Math.min(1, Math.abs(Math.sin(gamma) * Math.sin(turned(c))))) / RAD);
  const shape: IntensityFunction = (gamma, c) => {
    if (gamma >= Math.PI / 2) return 0;
    const horizon = Math.min(1, (Math.PI / 2 - gamma) / (4 * RAD));
    if (round) return front(gamma / RAD) * horizon;
    const lean = Math.atan2(Math.sin(gamma) * Math.cos(turned(c)), Math.cos(gamma)) / RAD - beam.peakDeg;
    return (lean < 0 ? back(-lean) : front(lean)) * beside(gamma, c) * horizon;
  };
  const planes = round ? 1 : linear ? planesAcross(Math.min(beam.half[0] + beam.half[1], beam.sideHalf * 2)) : 72;
  const steps = round ? 720 : planes > 72 ? 180 : 360;

  const fluxOf = (intensity: IntensityFunction, top: number) => {
    const cells = 180;
    let flux = 0;
    for (let k = 0; k < planes; k += 1) {
      for (let i = 0; i < cells; i += 1) {
        const gamma = ((i + 0.5) / cells) * top;
        flux += intensity(gamma, (k / planes) * 2 * Math.PI) * Math.sin(gamma) * (top / cells) * ((2 * Math.PI) / planes);
      }
    }
    return flux;
  };
  const inBeam = fluxOf(shape, Math.PI / 2);
  if (glows) {
    // As much glow as the lumens ask for. It fades toward straight up, where the body is held.
    const glow: IntensityFunction = (gamma, c) => (gamma < Math.PI / 2 ? 1 : Math.sin(gamma) ** 2) * (round ? 1 : beside(gamma, c));
    const share = Math.min(1, Math.max(0, (1 / beam.peakCdPerLumen - inBeam) / (fluxOf(glow, Math.PI) - inBeam)));
    return buildTable((gamma, c) => (1 - share) * shape(gamma, c) + share * glow(gamma, c), planes, steps);
  }

  // What the 50% and 10% angles leave unexplained is spill: faint light far
  // outside the beam. Without it a narrow beam's center comes out too bright.
  const missing = 1 / beam.peakCdPerLumen - inBeam;
  const spill = Math.min(0.08, Math.max(0, missing / Math.PI));
  return buildTable(
    (gamma, c) => shape(gamma, c) + (gamma < Math.PI / 2 ? spill * Math.cos(gamma) : 0),
    planes,
    steps,
  );
}

/**
 * Typical recessed wall washer, for products whose maker publishes no IES file.
 * Medians of six measured ones (Lutron Rania D2, Delta Light Nime II, and
 * Visual Comfort Element 2 and 3, ENTRA 3 and ENTRA CL 2).
 */
export const TYPICAL_WALL_WASH: MeasuredBeam = {
  peakDeg: 14,
  peakCdPerLumen: 1.04,
  half: [22, 25],
  tenth: [45, 57],
  sideHalf: 29,
  sideTenth: 63,
};

/** Asymmetric distribution; c = 0 points at the wall. */
export function wallWashTable(): DistributionTable {
  return measuredTable(TYPICAL_WALL_WASH);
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
    planesAcross(acrossDeg),
    180,
  );
}

/** Bare glowing globe. */
export function omniTable(): DistributionTable {
  return buildTable(() => 1);
}

/** Glowing tube, as bright from everywhere: most of its light leaves it squarely, none goes along it. c = 0 runs along the tube. */
export function tubeTable(): DistributionTable {
  return buildTable((gamma, c) => Math.sqrt(Math.max(0, 1 - (Math.sin(gamma) * Math.cos(c)) ** 2)), 72, 180);
}

/**
 * A glowing tube that hangs as one piece, from far away: its axis is straight
 * down. A level ring is the same all around. One that hangs upright has its
 * front along its plane, and sends the least that way.
 */
export function hungTubeTable(form: "hoop" | "loop" | "tube"): DistributionTable {
  if (form === "tube") return buildTable((gamma) => Math.sin(gamma));
  const pieces = 48;
  return buildTable(
    (gamma, c) => {
      const [down, front, side] = [Math.cos(gamma), Math.sin(gamma) * Math.cos(c), Math.sin(gamma) * Math.sin(c)];
      let sum = 0;
      for (let k = 0; k < pieces; k += 1) {
        const angle = ((k + 0.5) / pieces) * 2 * Math.PI;
        // A piece of tube shines with the sine of the angle to the way it runs.
        const along = Math.cos(angle) * front + Math.sin(angle) * (form === "hoop" ? side : down);
        sum += Math.sqrt(Math.max(0, 1 - along * along));
      }
      return sum;
    },
    form === "hoop" ? 1 : 24,
    90,
  );
}

const bothWays = new WeakMap<DistributionTable, DistributionTable>();

/** The same beam up and down, half of the lumens each way. One table for each beam, so that lights with the same one share it. */
export function upAndDown(table: DistributionTable): DistributionTable {
  let both = bothWays.get(table);
  if (!both) {
    both = buildTable((gamma, c) => sampleTable(table, gamma, c) + sampleTable(table, Math.PI - gamma, c), table.cPlanes, table.gammaSteps);
    bothWays.set(table, both);
  }
  return both;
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
