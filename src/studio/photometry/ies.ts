/**
 * IES LM-63 photometric files, as published by lighting manufacturers.
 *
 * Reads the 1986, 1991, 1995, 2002 and 2019 revisions of the text format with
 * Type C photometry, which is what architectural fixtures use.
 */
import { buildTable, type DistributionTable } from "./distribution";

export class IesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IesError";
  }
}

export type IesFile = {
  keywords: Record<string, string>;
  /** Total lumens found by integrating the candela values. */
  lumens: number;
  /** Lumens printed in the file; null for absolute photometry (-1). */
  ratedLumens: number | null;
  inputWatts: number;
  verticalAngles: number[];
  horizontalAngles: number[];
  /** candela[h][v], multipliers already applied. */
  candela: number[][];
  /** Luminous opening in metres (0 = point). */
  opening: { width: number; length: number; height: number };
  /** True when the light is not the same all the way around the axis. */
  asymmetric: boolean;
  /** Direction (degrees) the light leans toward, 0 when it doesn't lean. */
  frontDeg: number;
  /** Full beam (50%) and field (10%) angles measured from the brightest direction near the axis. */
  beamDeg: number | null;
  fieldDeg: number | null;
  maxCandela: number;
  centerCandela: number;
  /** Turned so c = 0 is the side the light leans toward (the wall, for a wall washer). */
  table: DistributionTable;
  /** With the file's own planes: c = 0 runs along the fixture, as linear lights need. */
  tableAlong: DistributionTable;
};

const MAX_ANGLES = 1000;

function bracket(angles: number[], value: number) {
  let low = 0;
  let high = angles.length - 1;
  if (value <= angles[0]) return { index: 0, t: 0 };
  if (value >= angles[high]) return { index: Math.max(0, high - 1), t: high > 0 ? 1 : 0 };
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (angles[middle] <= value) low = middle;
    else high = middle;
  }
  return { index: low, t: (value - angles[low]) / (angles[low + 1] - angles[low]) };
}

/** Folds a horizontal angle into the range the file actually covers. */
function foldHorizontal(angles: number[], degrees: number) {
  const first = angles[0];
  const last = angles[angles.length - 1];
  let c = ((degrees % 360) + 360) % 360;
  if (angles.length === 1) return first;
  if (first === 0 && last === 90) {
    if (c > 180) c = 360 - c;
    return c > 90 ? 180 - c : c;
  }
  if (first === 0 && last === 180) return c > 180 ? 360 - c : c;
  if (first === 90 && last === 270) {
    // LM-63-2002: symmetric about the 90-270 plane.
    if (c < 90) return 180 - c;
    return c > 270 ? 540 - c : c;
  }
  return c;
}

export function candelaAt(file: Pick<IesFile, "verticalAngles" | "horizontalAngles" | "candela">, gammaDeg: number, cDeg: number) {
  const { verticalAngles, horizontalAngles, candela } = file;
  if (gammaDeg < verticalAngles[0] - 1e-6 || gammaDeg > verticalAngles[verticalAngles.length - 1] + 1e-6) return 0;
  const v = bracket(verticalAngles, gammaDeg);
  const row = (h: number) => {
    const values = candela[h];
    return values.length === 1
      ? values[0]
      : values[v.index] * (1 - v.t) + values[v.index + 1] * v.t;
  };
  if (horizontalAngles.length === 1) return row(0);

  const folded = foldHorizontal(horizontalAngles, cDeg);
  const last = horizontalAngles[horizontalAngles.length - 1];
  // A full sweep that stops short of 360 (0, 15 ... 345) wraps back to the first plane.
  if (folded > last) {
    const t = (folded - last) / (360 - last + horizontalAngles[0]);
    return row(horizontalAngles.length - 1) * (1 - t) + row(0) * t;
  }
  const h = bracket(horizontalAngles, folded);
  return row(h.index) * (1 - h.t) + row(h.index + 1) * h.t;
}

export function parseIes(text: string): IesFile {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  const tiltLine = lines.findIndex((line) => /^\s*TILT\s*=/i.test(line));
  if (tiltLine < 0) throw new IesError("This doesn't look like an IES file: it has no TILT line.");

  const keywords: Record<string, string> = {};
  let lastKey = "";
  for (const line of lines.slice(0, tiltLine)) {
    const match = /^\s*\[([^\]]+)\]\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1].trim().toUpperCase();
    const value = match[2].trim();
    if (key === "MORE" && lastKey) keywords[lastKey] = `${keywords[lastKey]} ${value}`.trim();
    else {
      keywords[key] = value;
      lastKey = key;
    }
  }

  const tilt = lines[tiltLine].split("=")[1]?.trim().toUpperCase() ?? "NONE";
  const numbers = lines
    .slice(tiltLine + 1)
    .join(" ")
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  let cursor = 0;
  const next = (what: string) => {
    const value = numbers[cursor];
    cursor += 1;
    if (value === undefined || !Number.isFinite(value)) throw new IesError(`The IES file is cut short or damaged (${what}).`);
    return value;
  };

  if (tilt === "INCLUDE") {
    next("tilt geometry");
    const pairs = next("tilt angle count");
    if (!(pairs >= 0 && pairs <= MAX_ANGLES)) throw new IesError("The IES file has an invalid TILT table.");
    for (let i = 0; i < pairs * 2; i += 1) next("tilt table");
  } else if (tilt !== "NONE") {
    throw new IesError("This IES file refers to a separate TILT file, which isn't supported.");
  }

  const lamps = next("number of lamps");
  const lumensPerLamp = next("lumens per lamp");
  const multiplier = next("candela multiplier");
  const verticalCount = next("vertical angle count");
  const horizontalCount = next("horizontal angle count");
  const photometricType = next("photometric type");
  const unitsType = next("units type");
  const width = next("opening width");
  const length = next("opening length");
  const height = next("opening height");
  const ballastFactor = next("ballast factor");
  next("future use");
  const inputWatts = next("input watts");

  if (photometricType !== 1) {
    throw new IesError("Only Type C photometry is supported. This file is Type A or B, used for floodlights and signals.");
  }
  const count = (value: number, what: string) => {
    if (!Number.isInteger(value) || value < 1 || value > MAX_ANGLES) throw new IesError(`The IES file has an invalid ${what}.`);
    return value;
  };
  count(verticalCount, "vertical angle count");
  count(horizontalCount, "horizontal angle count");

  const readAngles = (n: number, what: string) => {
    const angles = Array.from({ length: n }, () => next(what));
    for (let i = 1; i < n; i += 1) {
      if (!(angles[i] > angles[i - 1])) throw new IesError(`The IES file's ${what} are out of order.`);
    }
    return angles;
  };
  const verticalAngles = readAngles(verticalCount, "vertical angles");
  const horizontalAngles = readAngles(horizontalCount, "horizontal angles");
  // Ballast factor 0 appears in sloppy files; it would black the fixture out.
  const scale = multiplier * (ballastFactor > 0 ? ballastFactor : 1);
  const candela = Array.from({ length: horizontalCount }, () =>
    Array.from({ length: verticalCount }, () => Math.max(0, next("candela values") * scale)),
  );

  const shape = { verticalAngles, horizontalAngles, candela };
  const planes = horizontalCount === 1 ? 1 : 72;
  let lumens = 0;
  const gammaSteps = 720;
  for (let c = 0; c < planes; c += 1) {
    for (let g = 0; g < gammaSteps; g += 1) {
      const from = (g / gammaSteps) * 180;
      const to = ((g + 1) / gammaSteps) * 180;
      const mean = candelaAt(shape, (from + to) / 2, (c / planes) * 360);
      lumens +=
        mean * (Math.cos((from * Math.PI) / 180) - Math.cos((to * Math.PI) / 180)) * ((2 * Math.PI) / planes);
    }
  }
  if (!(lumens > 0)) throw new IesError("The IES file contains no light output.");

  // Where the light leans: the sideways part of the flux vector.
  let leanX = 0;
  let leanY = 0;
  let maxCandela = 0;
  for (let c = 0; c < planes; c += 1) {
    const angle = (c / planes) * 2 * Math.PI;
    for (let g = 0; g <= 180; g += 1) {
      const value = candelaAt(shape, g, (c / planes) * 360);
      if (value > maxCandela) maxCandela = value;
      const s = Math.sin((g * Math.PI) / 180);
      leanX += value * s * s * Math.cos(angle);
      leanY += value * s * s * Math.sin(angle);
    }
  }
  const lean = Math.hypot(leanX, leanY) / (planes * maxCandela * 90);
  const leans = planes > 1 && lean > 0.01;
  const frontDeg = leans ? (((Math.atan2(leanY, leanX) * 180) / Math.PI) + 360) % 360 : 0;

  const angleAt = (fraction: number) => {
    const plane = (c: number) => {
      let peak = 0;
      for (let g = 0; g <= 45; g += 0.5) peak = Math.max(peak, candelaAt(shape, g, c));
      let wasAbove = false;
      for (let g = 0; g <= 180; g += 0.1) {
        const value = candelaAt(shape, g, c);
        if (value >= peak * fraction) wasAbove = true;
        else if (wasAbove && g > 1) return g;
      }
      return null;
    };
    const a = plane(frontDeg);
    const b = plane(frontDeg + 180);
    return a === null || b === null ? null : a + b;
  };

  const turned = (byDeg: number) =>
    buildTable((gamma, c) => candelaAt(shape, (gamma * 180) / Math.PI, (c * 180) / Math.PI + byDeg), planes, 360);
  const unit = unitsType === 2 ? 1 : 0.3048;
  return {
    keywords,
    lumens,
    ratedLumens: lumensPerLamp > 0 ? lumensPerLamp * Math.max(1, lamps) : null,
    inputWatts,
    verticalAngles,
    horizontalAngles,
    candela,
    opening: { width: Math.abs(width) * unit, length: Math.abs(length) * unit, height: Math.abs(height) * unit },
    asymmetric: leans,
    frontDeg,
    beamDeg: angleAt(0.5),
    fieldDeg: angleAt(0.1),
    maxCandela,
    centerCandela: candelaAt(shape, 0, 0),
    table: turned(frontDeg),
    tableAlong: turned(0),
  };
}

/** Writes a distribution as an IES file, for programs such as Blender or DIALux. */
export function writeIes(
  table: DistributionTable,
  options: { lumens: number; watts?: number; name: string; note?: string },
) {
  const step = 180 / table.gammaSteps;
  const stride = Math.max(1, Math.round(2.5 / step / 2));
  const vertical: number[] = [];
  for (let g = 0; g <= table.gammaSteps; g += stride) vertical.push(g);
  const planes = table.cPlanes === 1 ? [0] : Array.from({ length: table.cPlanes + 1 }, (_, i) => i);
  const wrap = (values: string[]) => {
    const rows: string[] = [];
    for (let i = 0; i < values.length; i += 10) rows.push(values.slice(i, i + 10).join(" "));
    return rows.join("\n");
  };
  const ascii = (value: string) => value.replace(/[^\x20-\x7e]/g, "-");
  return [
    "IESNA:LM-63-2002",
    "[TEST] AV-SW Light Studio export",
    "[TESTLAB] none",
    "[ISSUEDATE] generated",
    "[MANUFAC] see fixture schedule",
    `[LUMINAIRE] ${ascii(options.name)}`,
    ...(options.note ? [`[OTHER] ${ascii(options.note)}`] : []),
    "TILT=NONE",
    `1 -1 1 ${vertical.length} ${planes.length} 1 2 0 0 0`,
    `1 1 ${options.watts ?? 0}`,
    wrap(vertical.map((g) => (g * step).toFixed(2))),
    wrap(planes.map((c) => ((c * 360) / table.cPlanes).toFixed(2))),
    ...planes.map((c) =>
      wrap(
        vertical.map((g) =>
          (table.cdPerLumen[(c % table.cPlanes) * (table.gammaSteps + 1) + g] * options.lumens).toFixed(2),
        ),
      ),
    ),
    "",
  ].join("\n");
}
