/**
 * What the ray tracer knows about a room: plain arrays, so that several workers
 * can be given a copy. The engine fills these from what it has on screen.
 */
import type { Light, Vec3 } from "../light/lights";
import type { WallId } from "../model/types";
import type { Rgb } from "../photometry/color";
import type { Clouds, Micro } from "../scene/micro";
import type { TraceTexture } from "./textures";

/** One of these for every triangle; rays can pass some of them. */
export const KIND = {
  /** Also mirrors. */
  solid: 1,
  /** Leaves and lace: pictures with holes in them. */
  leaves: 2,
  /** Window glass and glass screens, which the light solver ignores as well. */
  glass: 4,
  /** Parts of lamps. Their lumens are for the whole lamp, so these never block its light. */
  fitting: 8,
} as const;

/** Added to the kind: walls and ceiling are left out when the camera looks in from behind them. */
export const BEHIND: Record<WallId | "ceiling", number> = { north: 16, east: 32, south: 64, west: 128, ceiling: 256 };

export type TraceGeometry = {
  /** Three numbers for each corner, metres. */
  positions: Float32Array;
  normals: Float32Array;
  /** Two for each corner. On glowing parts the first is their share of the brightness. */
  uvs: Float32Array;
  /** Three corners for each triangle. */
  indices: Uint32Array;
  /** Kind and hiding wall of each triangle. */
  kinds: Uint16Array;
  /** Object each triangle belongs to. */
  objects: Uint16Array;
};

export type TraceObject = {
  /** Place in the list of materials; -1 for glass and glowing parts. */
  material: number;
  /** Seen from behind as well. */
  twoSided?: boolean;
  /** Thin enough to pass light: leaves and drapery. */
  thin?: boolean;
  /** A ceiling with openings for recessed lamps. */
  open?: boolean;
  /** Window glass reflects on the side of the room only, a screen on both. */
  glass?: "window" | "screen" | "mirror";
  /** Lamp this is the lens or shade of, or with a material of its own the inside of; -2 when it is switched off for good. */
  lamp?: number;
  /** Fire: adds its light to what is behind it. Its normals are the colors of its corners. */
  veil?: boolean;
  /** Average share of light it gives back, for light that has bounced. */
  reflectance: Rgb;
};

export type TraceMaterial = {
  /** Multiplies the texture, linear. */
  color: Rgb;
  metalness: number;
  roughness: number;
  /** Strength of the surface relief; 0 for none. */
  relief: number;
  clearcoat: number;
  /** Color of the soft shine of fabric, black for none. */
  sheen: Rgb;
  sheenRoughness: number;
  /** Places in the list of textures; -1 for none. */
  map: number;
  /** Relief in red and green, roughness in blue, metal in alpha. */
  detail: number;
  /** Places less opaque than this are holes. */
  cutout: number;
  /** Texture coordinates from the object's own: u' = a u + c v + e, v' = b u + d v + f. */
  uv: [number, number, number, number, number, number];
  /** Structure finer than the textures, and how often its picture repeats for each unit of the object's own coordinates. */
  micro?: Micro & { turns: [number, number] };
  clouds?: Clouds & { turns: number };
  /** The sharper picture of the texture: its place in the list, the largest change of color, and the largest height as a slope. */
  fine?: { texture: number; tone: number; slope: number };
};

export type TraceLamp = {
  light: Light;
  /** Tint at luminance 1. */
  color: Rgb;
  /** Dimmer, 0 to 1. */
  level: number;
  /** Half the width of what glows, metres; it makes the edge of a shadow soft. For the sun, half its angle. */
  radius: number;
  /** Direction the opening of the lamp faces, when that isn't where it is aimed. */
  facing?: Vec3;
  /** Glowing area in m2; for linear light the width of the lens in metres. 0 for daylight. */
  lensArea: number;
  /** Glows alike in all directions. */
  diffuse: boolean;
};

/** Brightness of what glows while it is off, against white in the same light: a frosted lens in its dark opening, and the fabric of a shade. */
export const UNLIT = { lens: 0.38, shade: 0.8 };
/** Share of its brightness that a globe or shade loses where it turns away: light has more glass or cloth to get through. */
export const TURNED_AWAY = 0.45;

/** Openings for recessed lamps: x, y, z, radius (negative for a square one) and turn, five numbers each. */
export type TraceHoles = Float32Array;

/** The world outside, wrapped around the horizon. */
export type TraceOutside = {
  picture: TraceTexture;
  /** Radius of the sphere it is painted on and the height of its middle, metres. */
  radius: number;
  height: number;
};

export type TraceRoom = {
  geometry: TraceGeometry;
  objects: TraceObject[];
  materials: TraceMaterial[];
  textures: TraceTexture[];
  holes: TraceHoles;
};

/** What changes with a dimmer, a lighting scene or the time of day. */
export type TraceLight = {
  /** Light on every corner as the solver found it, lux in red, green and blue. */
  lux: Float32Array;
  lamps: TraceLamp[];
  outside: TraceOutside | null;
  /** The solver's light is all there is: a room without lamps. */
  plain: boolean;
};

export type TraceView = {
  width: number;
  height: number;
  eye: Vec3;
  /** Direction through the top left of the picture, and the steps for each pixel to the right and down. */
  corner: Vec3;
  right: Vec3;
  down: Vec3;
  /** For plans: rays start at the corner and its steps instead, and all go this way. */
  flat: Vec3 | null;
  /** Radius of the lens opening and distance that stays sharp. 0 keeps everything sharp. */
  lens: number;
  focus: number;
  /** Nothing nearer than this is seen. */
  near: number;
  /** Walls and ceiling to look through, bits of `BEHIND`. */
  hidden: number;
  /** Seen where there is nothing, when the camera is outside. Null shows the outdoors. */
  backdrop: Rgb | null;
  /** Brightness of the outdoors, cd/m2 for white. */
  outside: number;
  /** Lenses are shown no brighter than about this, cd/m2. */
  glowLimit: number;
  /** Single samples brighter than this are cut, cd/m2. */
  clamp: number;
};
