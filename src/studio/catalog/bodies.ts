/**
 * How big lights are and where in them the light comes out. The solver, the 3D
 * shapes, the schedules and whatever keeps lights off walls all ask here, so
 * that they agree. Printed sizes come first; the rest are everyday ones.
 */
import { FORMS } from "./forms";
import { isSquare, openingOf, tiltLimit, type LightFamily, type LightOption, type PrintedRow } from "./types";

export type Shape = {
  family: Pick<LightFamily, "maxTilt" | "aperture" | "square" | "size" | "row">;
  option: Pick<LightOption, "form" | "aims" | "aperture" | "square" | "wallWash" | "shade" | "label" | "span" | "cells">;
};

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Wall of a housing around its opening, where only the opening is known. */
const RIM = 0.008;
/** Share of the width that the opening takes, where only the width is known. */
const OPEN = 0.62;
/** Lower than this a surface light is a flat disc and its lens reaches almost to the edge. */
const FLAT = 0.045;
/** A lamp leans this far inside its housing. One that aims farther has to swing as a whole. */
const LEANS = 45;
/** From the joint of a light that swings to its housing. */
export const KNUCKLE = 0.016;
/** From the end of a housing to the point the light is calculated from. In the open, so that nothing of the light is in its way. */
export const BEFORE_LENS = 0.005;
/** Air between a wall and a light in front of it: a cylinder has a bracket, an up-and-down light sits right on its plate. */
const GAPS: Partial<Record<LightOption["form"], number>> = { "wall-cylinder": 0.022, "wall-up-down": 0.004 };
export const gapOf = ({ option }: Pick<Shape, "option">) => GAPS[option.form] ?? 0;

const HEIGHTS = { surface: 0.13, "pendant-cylinder": 0.2, "pendant-shade": 0.17, "wall-cylinder": 0.18, "wall-up-down": 0.12 };
/** A light wider than this is a disc rather than a drum, unless its maker prints how high it is. */
const DISC = 0.25;
/** The opening of a wide, low light doesn't grow with it. */
const WIDEST = 0.06;

export type Cylinder = {
  /** Half its width, or half of a side. */
  radius: number;
  height: number;
  /** Half the width of the opening. */
  opening: number;
  square: boolean;
  /** A flat disc that glows over nearly all of its width. */
  flat: boolean;
  /** How much of the height, from below, glows instead of being metal. */
  diffuser?: number;
  /** Turns as a whole when it is aimed. The others lean inside. */
  swings: boolean;
};

/** Housing of a light that isn't built in. For pendants with a shade it is the part above the shade. */
export function cylinderOf(version: Shape): Cylinder {
  const { family, option } = version;
  const { form } = option;
  const known = form in HEIGHTS ? HEIGHTS[form as keyof typeof HEIGHTS] : HEIGHTS.surface;
  const printed = option.aperture ?? family.aperture;
  const width = form === "pendant-shade" ? family.size?.housing : family.size?.width;
  const height = clamp(family.size?.height ?? known * Math.min(1, DISC / (width ?? DISC)), 0.008, 1.5);
  const flat = form === "surface" && height < FLAT;
  const radius = clamp(width ? width / 2 : openingOf(version) / 2 + RIM, 0.012, 0.4);
  const opening = Math.min(radius - 0.0025, printed ? printed / 2 : width ? (flat ? radius * 0.9 : Math.min(WIDEST, radius * OPEN)) : openingOf(version) / 2);
  const diffuser = family.size?.diffuser && Math.min(family.size.diffuser, height * 0.9);
  return { radius, height, opening, square: isSquare(version), flat, diffuser, swings: SWINGING.includes(form) && !family.row && tiltLimit(version).degrees > LEANS };
}

/** Plate on the wall that holds a cylinder: no smaller than what it covers, so a slim one has a plate that is wider than itself. */
export function bracketOf(version: Shape) {
  const { radius, height } = cylinderOf(version);
  return { width: clamp(radius * 2.1, 0.07, 0.116), height: Math.min(0.116, height * 0.75) };
}

/** Lights that can hang on a joint. */
const SWINGING: ReadonlyArray<LightOption["form"]> = ["surface", "pendant-cylinder"];

/** Piece of track that each head is shown on. */
export const TRACK = { width: 0.032, height: 0.019, length: 0.36 };

/** From the front edge of a track head back to its lens, so that it doesn't glare. */
export const SET_BACK = 0.02;

/** Head of a track light: half its width, and how far it goes to the front and to the back of the joint it turns in. */
export function headOf(version: Shape) {
  const { width, height } = version.family.size ?? {};
  const opening = openingOf(version) / 2;
  if (!width) return { radius: opening + 0.006, opening, front: 0.03, back: 0.075 };
  const radius = clamp(width / 2, 0.012, 0.08);
  // Behind the joint there is only so much room below the track.
  const long = clamp(height ?? Math.max(0.105, width), 0.07, 0.24);
  const back = Math.min(0.075, long * 0.6);
  return { radius, opening: version.option.aperture ? opening : radius * 0.8, front: long - back, back };
}

/** Lights that can have several cells in a row: flat trims in the ceiling, boxes on it, and bars for a track. */
const ROWS: ReadonlyArray<LightOption["form"]> = ["downlight", "adjustable", "wall-washer", "surface", "track"];
/** Width and height of a bar for a track, where its sheet leaves them out. */
const BAR = { width: 0.026, height: 0.035 };

export type Row = {
  kind: PrintedRow["kind"];
  /** Outside of the body. Its long side lies across the way the light faces. */
  length: number;
  width: number;
  /** From the ceiling or the track down to its lower edge; 0 for what is built in. */
  height: number;
  /** Edge of the body around its cells: a flange, or the wall of a box. */
  rim: number;
  /** Middles of the cells along the body, from its own middle. */
  places: number[];
  /** From cell to cell. */
  pitch: number;
  /** How wide a cell, a lamp or a head is. */
  across: number;
  round: boolean;
  bare: boolean;
};

/**
 * Where the cells, lamps or heads of a light are that has several in a row.
 * Sheets print the body and how many there are, hardly ever the rest: cells
 * share the length, and where they don't fill a box or a bar, they sit together
 * at one end of it, as its maker draws it, with the driver beside them.
 */
export function rowOf(version: Shape): Row | null {
  const { family, option } = version;
  const { row } = family;
  const long = option.span ?? family.size?.width;
  if (!row || !long || !ROWS.includes(option.form)) return null;
  const { builtIn } = FORMS[option.form];
  const length = clamp(long, 0.04, 3);
  const width = clamp(row.short ?? BAR.width, 0.01, length);
  const height = builtIn ? 0 : clamp(family.size?.height ?? (option.form === "track" ? BAR.height : HEIGHTS.surface), 0.008, 0.6);
  const rim = !builtIn ? lipOf(width / 2) + 0.0004 : row.bare ? 0.0006 : 0.003 + width * 0.08;
  const body = { kind: row.kind, length, width, height, rim, round: row.round ?? false, bare: row.bare ?? false };
  const spread = (count: number, pitch: number, from = 0) => Array.from({ length: count }, (_, i) => from + (i - (count - 1) / 2) * pitch);
  const given = option.cells ?? row.count;
  if (row.kind !== "cells") {
    // One at each end, and others between them.
    const count = Math.max(2, given ?? 2);
    const pitch = (length - Math.min(length * 0.7, row.head ?? width)) / (count - 1);
    return { ...body, places: spread(count, pitch), pitch, across: row.head ?? Math.min(width - 2 * rim, pitch * 0.9) };
  }
  const printed = option.aperture ?? family.aperture;
  const across = Math.min(width - 2 * rim, printed ?? Infinity);
  const room = length - 2 * rim;
  const close = printed ? printed * 1.35 : across * 0.93;
  const count = given ?? Math.max(1, Math.round(room / close));
  const even = room / count;
  /** Cells that stay as they are in a trim fill it, because their driver is above the ceiling. */
  const fills = builtIn && tiltLimit(version).degrees === 0;
  const pitch = Math.min(even, row.pitch ?? (fills || even <= (printed ? printed * 1.5 : width * 1.2) ? even : close));
  const spare = room - count * pitch;
  return { ...body, places: spread(count, pitch, builtIn || spare < pitch ? 0 : spare / 2), pitch, across };
}

/** Middle of the cells, from the middle of the body. */
export const middleOfRow = ({ places }: Pick<Row, "places">) => (places[0] + places[places.length - 1]) / 2;

/** How much of its width the lower edge of a housing takes, on each side. */
export const lipOf = (radius: number) => Math.min(0.0032, radius * 0.12);

/** Shade of a pendant, its rim below the end of the housing. */
export function shadeOf({ family, option }: Shape) {
  const width = clamp(option.shade?.width ?? family.size?.width ?? 0.2, 0.08, 1.2);
  const height = clamp(option.shade?.height ?? width * 0.56, 0.04, 1);
  return { radius: width / 2, height, /** It grips the lower end of the housing. */ overlap: 0.022 };
}

/** Face plate of a step light. With one printed size it is as high as it is wide. */
export function plateOf({ family, option }: Shape) {
  const { width, height } = family.size ?? {};
  return {
    width: clamp(width ?? height ?? 0.1, 0.03, 0.4),
    height: clamp(height ?? width ?? 0.055, 0.03, 0.4),
    /** Set in plaster, with only the opening left to see. */
    bare: /\b(flangeless|trimless|mud-in)\b/i.test(option.label),
  };
}

/** Bezel of a light in the floor, and the glass in it. */
export function bezelOf(version: Shape) {
  const { family } = version;
  const printed = version.option.aperture ?? family.aperture;
  const radius = clamp((family.size?.width ?? (printed ? printed + 0.03 : 0.1)) / 2, 0.012, 0.3);
  return { radius, opening: clamp(printed ? printed / 2 : radius * 0.7, 0.006, radius - 0.004), square: isSquare(version) };
}

/** Radius that the parts of a globe were drawn for. */
export const GLOBE = 0.115;

/** Glass ball of a pendant or a wall light. */
export function globeOf({ family }: Shape) {
  return { radius: clamp((family.size?.width ?? GLOBE * 2) / 2, 0.03, 0.4) };
}

/** From a wall to the glass ball in front of it. */
export const PLATE = 0.026;

/** Frame on a wall with a glowing glass in it. Sheets leave out how deep it is. */
export function panelOf({ family }: Shape) {
  const { width, height } = family.size ?? {};
  return { width: clamp(width ?? 0.16, 0.05, 1), height: clamp(height ?? width ?? 0.24, 0.05, 1.5), depth: 0.055 };
}

/** Ring that hangs level: half its width, and how wide and high its band is. Sheets print the band's height, seldom its width. */
export function ringOf({ family }: Shape) {
  const radius = clamp((family.size?.width ?? 0.9) / 2, 0.1, 1.6);
  const height = clamp(family.size?.height ?? 0.05, 0.012, 0.3);
  // A low one is a tube, a high one a band.
  return { radius, height, band: Math.min(0.034, radius * 0.2, Math.max(0.018, height * 0.7)) };
}

/** An everyday channel, where the library has no size. Its lens is where designs keep the place of a line of light. */
const CHANNEL = { width: 0.016, height: 0.011 };
/** The sides of a channel stand out this far beyond its lens, so that nobody looks straight into its edge. */
export const LENS_RIM = 0.0009;

/** A line of light from its end: how wide it is, and how far its body reaches behind and in front of the line its light comes from. */
export function lineOf({ family, option }: { family: Pick<LightFamily, "profile">; option: Pick<LightOption, "distribution"> }) {
  const { width, height } = family.profile ?? CHANNEL;
  // A tube glows to all sides, from its middle.
  const round = option.distribution === "omni";
  return { width, height, round, behind: round ? height / 2 : height + 0.001, before: round ? height / 2 : LENS_RIM };
}

/** The clips that hold a channel stand out this far at its sides, metres. */
export const CLIP_WIDTH = 0.0005;
/** A glowing tube stands on posts, this far from a wall or ceiling, as its maker draws it, metres. */
export const POST = 0.0127;

/**
 * From a surface to the lens of a line of light that is mounted on it, or to the
 * middle of a tube, metres. One that leans, in degrees, stands out far enough
 * that no edge of it goes into the surface.
 */
export function seatOf({ family, option }: { family: Pick<LightFamily, "profile" | "flush">; option: Pick<LightOption, "distribution"> }, lean = 0) {
  const { width, round, behind } = lineOf({ family, option });
  if (round) return behind + POST;
  const angle = (lean * Math.PI) / 180;
  return (family.flush ? 0.001 : behind) * Math.cos(angle) + (width / 2 + CLIP_WIDTH) * Math.abs(Math.sin(angle));
}

/** What holds a cable on top of a glowing tube stands this far out of it, metres. */
export const GRIP_HEIGHT = 0.012;

/** Glowing tube of a pendant: half its thickness, and half the width of its ring or half its length. */
export function tubeOf({ family, option }: Shape) {
  const radius = clamp((family.size?.width ?? 0.03) / 2, 0.003, 0.06);
  return { radius, half: clamp((option.span ?? 0.6) / 2, radius * 3, 2.5) };
}

/** A ring of light in the ceiling: from its middle to its outer edge and to the middle of its lens, and how wide that lens is. */
export function ceilingRingOf({ family, option }: Shape) {
  const width = clamp(family.size?.width ?? 0.014, 0.004, 0.08);
  const outer = clamp((option.span ?? 0.6) / 2, width * 2, 4);
  return { outer, middle: outer - width / 2, lens: Math.min(width, family.aperture ?? width) };
}

/** What hangs level and is long, or is from above: a bar, or a ring that hangs upright. */
export function barOf(version: Shape) {
  const { family, option } = version;
  if (option.form === "pendant-loop") {
    const { radius, half } = tubeOf(version);
    return { length: half * 2, thick: radius * 2 };
  }
  return { length: clamp(family.size?.width ?? 1.2, 0.2, 4), thick: clamp(family.size?.height ?? 0.03, 0.01, 0.2) };
}

/** What a light that is longer than it is wide takes up, seen from above, and whether its long side runs across its heading instead of along it. A bar counts with its piece of track. */
export function lieOf(version: Shape): { length: number; width: number; across: boolean } | null {
  const row = rowOf(version);
  if (row) {
    const width = row.kind === "heads" ? Math.max(row.width, row.across) : row.width;
    return version.option.form === "track" ? { length: railOf(row), width: Math.max(width, TRACK.width), across: true } : { length: row.length, width, across: true };
  }
  if (!FORMS[version.option.form].turns) return null;
  const { length, thick } = barOf(version);
  return { length, width: thick, across: false };
}

/** Piece of track that a bar is shown on. */
export const railOf = ({ length }: Pick<Row, "length">) => Math.max(TRACK.length, length + 0.04);

/** A sconce and a picture light are drawn at one size, like the lamps: to their sides, half their height, and out of the wall. */
const DRAWN: Partial<Record<LightOption["form"], { reach: number; half: number; depth: number }>> = {
  sconce: { reach: 0.07, half: 0.13, depth: 0.18 },
  picture: { reach: 0.2125, half: 0.035, depth: 0.184 },
};

/** Half of the height that a light on a wall takes. */
export function halfHeightOf(version: Shape): number {
  switch (version.option.form) {
    case "wall-cylinder":
    case "wall-up-down":
      return cylinderOf(version).height / 2;
    case "wall-globe":
      return globeOf(version).radius;
    case "wall-panel":
      return panelOf(version).height / 2;
    case "step":
      return plateOf(version).height / 2;
    default:
      return DRAWN[version.option.form]?.half ?? 0;
  }
}

/** How far a light on a wall comes out of it. */
export function depthOf(version: Shape): number {
  switch (version.option.form) {
    case "wall-cylinder":
    case "wall-up-down":
      return gapOf(version) + 2 * cylinderOf(version).radius;
    case "wall-globe":
      return PLATE + 2 * globeOf(version).radius;
    case "wall-panel":
      return panelOf(version).depth;
    case "step":
      return 0.02;
    default:
      return DRAWN[version.option.form]?.depth ?? 0;
  }
}

/** What a pendant takes up around the point its light comes from: up to where its cable begins, down to its lowest edge (negative when that is higher up), and to its sides. */
export type Extent = { above: number; below: number; radius: number };

const DECORATIVE: Partial<Record<LightOption["form"], Extent>> = {
  "pendant-cone": { above: 0.213, below: 0.036, radius: 0.144 },
  "table-lamp": { above: 0.14, below: 0.43, radius: 0.17 },
  "floor-lamp": { above: 0.16, below: 1.48, radius: 0.2 },
};

export function extentOf(version: Shape): Extent {
  const { form } = version.option;
  const known = DECORATIVE[form];
  if (known) return known;
  if (form === "pendant-globe") {
    const { radius } = globeOf(version);
    return { above: (0.18 * radius) / GLOBE, below: radius, radius };
  }
  if (form === "pendant-ring") {
    const { radius, height } = ringOf(version);
    return { above: height / 2, below: height / 2, radius };
  }
  if (form === "pendant-bar") {
    const { length, thick } = barOf(version);
    return { above: thick + BEFORE_LENS, below: -BEFORE_LENS, radius: length / 2 };
  }
  if (form === "pendant-hoop" || form === "pendant-loop" || form === "pendant-tube") {
    const { radius, half } = tubeOf(version);
    const tall = form === "pendant-hoop" ? radius : half;
    return { above: tall + GRIP_HEIGHT, below: tall, radius: form === "pendant-tube" ? radius : half };
  }
  const { radius, height, swings } = cylinderOf(version);
  if (form === "pendant-shade") {
    const shade = shadeOf(version);
    // Its light is counted from the rim of the shade.
    return { above: shade.height - shade.overlap + height + BEFORE_LENS, below: -BEFORE_LENS, radius: Math.max(shade.radius, radius) };
  }
  const arm = height + BEFORE_LENS + (swings ? KNUCKLE : 0);
  return { above: arm, below: -BEFORE_LENS, radius: swings ? arm : radius };
}

/** Room that a light needs to all sides, metres from its middle. */
export function reachOf(version: Shape): number {
  const { form } = version.option;
  const lies = lieOf(version);
  if (lies?.across) return lies.length / 2;
  if (form === "in-ground") return bezelOf(version).radius;
  if (form === "wall-globe") return globeOf(version).radius;
  if (form === "wall-panel") return panelOf(version).width / 2;
  if (form === "step") return plateOf(version).width / 2;
  if (form === "ceiling-ring") return ceilingRingOf(version).outer;
  if (form === "wall-cylinder") return Math.max(cylinderOf(version).radius, bracketOf(version).width / 2);
  if (form === "downlight" || form === "adjustable" || form === "wall-washer") return openingOf(version) / 2 + 0.014;
  return DRAWN[form]?.reach ?? extentOf(version).radius;
}

/** Half the width of the circle that shows where a light is: around its opening, or around all of a ring. */
export const outlineOf = (version: Shape) => (version.option.form === "ceiling-ring" ? ceilingRingOf(version).outer : openingOf(version) / 2);

/** Plate on the ceiling that a cable or a stem comes out of. */
export const CANOPY = { radius: 0.054, height: 0.036 };

/** What a light takes up on the ceiling itself, to all sides of its middle: its trim, the plate that its cable comes out of, or its piece of track. */
export function ceilingReach(version: Shape): number {
  const { form } = version.option;
  if (FORMS[form].mount === "pendant") return CANOPY.radius;
  return form === "track" ? railOf(rowOf(version) ?? { length: 0 }) / 2 : reachOf(version);
}

/** Shortest way from the ceiling to a pendant's light: the canopy and a little of the cable. */
export const shortestDrop = (version: Shape) => extentOf(version).above + CANOPY.height + 0.004;
