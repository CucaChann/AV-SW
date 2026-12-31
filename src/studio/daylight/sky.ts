/**
 * Sun, moon and sky at a moment: how much light, from where and in which color.
 *
 * - Clear days: Bird's spectral daylight model (SPECTRL2) with a clear day's
 *   haze. Low sun and twilight: the illuminance curve of the US Naval
 *   Observatory's Circular 171. The two meet at a height of 5 degrees.
 * - Partly cloudy and overcast: the daylight availability formulas of the IES.
 * - How the brightness is spread: `atmosphere.ts` for the blue parts, the
 *   standard overcast sky (three times brighter overhead than at the horizon)
 *   for cloud.
 *
 * These are typical skies. A real day can easily be half or double as bright.
 */
import type { Moment, Site, Vec3 } from "../model/types";
import { luminanceOf, unitLuminance, type Rgb } from "../photometry/color";
import { skyGlow } from "./atmosphere";
import { fullMoon, skyDirection, sunAt, type SunPlace } from "./sun";

const RAD = Math.PI / 180;

/** Height of the sun; its light on a surface facing it, lux, and the color of that; light of the clear sky on open ground, lux. */
const CLEAR: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [-18, 0, 3.81, 0.27, 0, 0.000645],
  [-15, 0, 3.81, 0.27, 0, 0.00202],
  [-12, 0, 3.81, 0.27, 0, 0.00806],
  [-10, 0, 3.81, 0.27, 0, 0.0421],
  [-8, 0, 3.81, 0.27, 0, 0.348],
  [-7, 0, 3.81, 0.27, 0, 1.09],
  [-6, 0, 3.81, 0.27, 0, 3.41],
  [-5, 0, 3.81, 0.27, 0, 10.4],
  [-4, 0, 3.81, 0.27, 0, 29.9],
  [-3, 0, 3.81, 0.27, 0, 79.1],
  [-2, 0, 3.81, 0.27, 0, 189],
  [-1, 0, 3.81, 0.27, 0, 405],
  [0, 256, 3.43, 0.38, 0, 759],
  [1, 1082, 2.81, 0.56, 0, 1249],
  [2, 2941, 2.39, 0.69, 0, 1818],
  [3, 5937, 2.1, 0.77, 0.05, 2378],
  [4, 9859, 1.89, 0.82, 0.12, 2900],
  [5, 14378, 1.75, 0.86, 0.18, 3480],
  [7, 24065, 1.57, 0.9, 0.29, 4846],
  [10, 37809, 1.42, 0.93, 0.41, 6530],
  [15, 55792, 1.31, 0.96, 0.54, 8781],
  [20, 68436, 1.25, 0.96, 0.62, 10516],
  [30, 84154, 1.2, 0.97, 0.71, 13024],
  [45, 96178, 1.16, 0.98, 0.77, 15404],
  [60, 102090, 1.15, 0.98, 0.8, 16820],
  [90, 105797, 1.14, 0.98, 0.82, 17834],
];

/** Full moon high in the sky: a quarter of a lux, against that of the sun. */
const MOONLIGHT = 0.25 / 105797;
const MOON_TINT: Rgb = [1.17, 0.98, 0.72];
/** What the sky gives without sun or moon: stars, glowing air and the lights of a town far off, lux. */
const DARK_NIGHT = 0.01;
const NIGHT_TINT: Rgb = [0.75, 1, 1.75];
/** Haze and clouds let daylight through almost white. */
const CLOUD_TINT: Rgb = [0.98, 1, 1.05];
/** Share of the sky that broken clouds cover. */
const CLOUD_COVER = 0.5;
/** Grass, paths and terraces. */
const GROUND: Rgb = [0.2, 0.195, 0.16];

type ClearLight = { direct: number; tint: Rgb; sky: number };

function clearLight(height: number): ClearLight {
  const h = Math.min(90, Math.max(CLEAR[0][0], height));
  let i = 1;
  while (CLEAR[i][0] < h) i += 1;
  const a = CLEAR[i - 1];
  const b = CLEAR[i];
  const t = (h - a[0]) / (b[0] - a[0]);
  const between = (k: number) => a[k] + (b[k] - a[k]) * t;
  return {
    direct: between(1),
    tint: unitLuminance([between(2), between(3), between(4)]),
    // The sky's light changes by a factor for each degree at dusk.
    sky: Math.exp(Math.log(a[5]) + (Math.log(b[5]) - Math.log(a[5])) * t),
  };
}

const smooth = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Direct sun and skylight for a kind of sky, lux. */
export function daylightLevels(sky: Moment["sky"], height: number): { direct: number; sky: number } {
  const clear = clearLight(height);
  if (sky === "clear") return { direct: clear.direct, sky: clear.sky };
  const up = Math.max(0.001, Math.sin(height * RAD));
  // The formulas for clouds are for daytime. Below, clouds hold back a share of the clear sky's light.
  const day = smooth(2, 6, height);
  if (sky === "partly") {
    return {
      direct: height > 0 ? 127500 * Math.exp(-0.8 / up) : 0,
      sky: (300 + 45000 * up) * day + 0.7 * clear.sky * (1 - day),
    };
  }
  return { direct: 0, sky: (300 + 21000 * up) * day + 0.4 * clear.sky * (1 - day) };
}

const ROWS = 32;
const COLUMNS = 40;
/** Rows are heights and columns angles away from the sun's direction, closer together at the horizon and near the sun. */
const heightOfRow = (row: number) => 90 * (row / (ROWS - 1)) ** 1.6;
const angleOfColumn = (column: number) => 180 * (column / (COLUMNS - 1)) ** 1.5;
export const rowOfHeight = (height: number) => (Math.min(90, Math.max(0, height)) / 90) ** (1 / 1.6) * (ROWS - 1);
export const columnOfAngle = (angle: number) => (Math.min(180, Math.max(0, angle)) / 180) ** (1 / 1.5) * (COLUMNS - 1);

/** Brightness by direction: rows of columns, for red, green and blue. */
export type Dome = { rows: number; columns: number; light: Float32Array };

const shapes = new Map<number, { dome: Float32Array; onGround: number }>();

/** The clear sky with the sun at a height, and the light it would give on open ground. */
function clearShape(height: number) {
  // Tenths of a degree are close enough, and dragging the time back and forth finds them again.
  const key = Math.round(Math.max(-18, height) * 10);
  let shape = shapes.get(key);
  if (shape) return shape;
  const dome = new Float32Array(ROWS * COLUMNS * 3);
  const sun = (key / 10) * RAD;
  for (let i = 0; i < ROWS; i += 1) {
    const h = heightOfRow(i) * RAD;
    for (let j = 0; j < COLUMNS; j += 1) {
      const toward = Math.sin(h) * Math.sin(sun) + Math.cos(h) * Math.cos(sun) * Math.cos(angleOfColumn(j) * RAD);
      dome.set(skyGlow(Math.sin(h), Math.sin(sun), toward), (i * COLUMNS + j) * 3);
    }
  }
  shape = { dome, onGround: luminanceOf(onGround({ rows: ROWS, columns: COLUMNS, light: dome })) };
  if (shapes.size > 60) shapes.clear();
  shapes.set(key, shape);
  return shape;
}

/** Adds up the light of a dome on level ground. */
function onGround(dome: Dome): Rgb {
  return gather(dome, (up) => up);
}

/** Adds up a dome, each direction counted by `weight` of the sine of its height and its angle from the sun, in radians. */
function gather({ rows, columns, light }: Dome, weight: (up: number, angle: number) => number): Rgb {
  const total: Rgb = [0, 0, 0];
  for (let i = 0; i < rows - 1; i += 1) {
    const h0 = heightOfRow(i) * RAD;
    const h1 = heightOfRow(i + 1) * RAD;
    const up = Math.sin((h0 + h1) / 2);
    const band = Math.sin(h1) - Math.sin(h0);
    for (let j = 0; j < columns - 1; j += 1) {
      const a0 = angleOfColumn(j) * RAD;
      const a1 = angleOfColumn(j + 1) * RAD;
      const share = band * (a1 - a0) * (weight(up, (a0 + a1) / 2) + weight(up, -(a0 + a1) / 2));
      if (share === 0) continue;
      const at = (i * columns + j) * 3;
      for (let k = 0; k < 3; k += 1) {
        total[k] += (share * (light[at + k] + light[at + 3 + k] + light[at + columns * 3 + k] + light[at + columns * 3 + 3 + k])) / 4;
      }
    }
  }
  return total;
}

export type Beam = {
  /** Lux on a surface facing it. */
  lux: number;
  /** Luminance 1. */
  color: Rgb;
  /** Direction from the room to it. */
  toward: Vec3;
  moon: boolean;
};

export type Sky = {
  sun: SunPlace;
  /** Compass direction of the sun in the room's own axes, degrees. */
  sunHeading: number;
  /** The sun or the moon; null when neither gives light. */
  beam: Beam | null;
  /** Where a full moon is, for the picture. */
  moon: Vec3 | null;
  /** The blue parts of the sky, cd/m2. */
  clear: Dome;
  /** Share of the sky covered by cloud, and the brightness of cloud overhead, cd/m2. It is a third of that at the horizon when all is covered. */
  cover: number;
  cloud: Rgb;
  /** Color of the low sun on broken clouds, and how much of theirs it makes on average; 0 by day and by night. */
  cloudGlow: { color: Rgb; share: number };
  /** Light on open ground from the sky alone, and with the sun or moon, lux. */
  skylight: Rgb;
  daylight: Rgb;
  /** Brightness of the ground, cd/m2. */
  ground: Rgb;
  /** Whether lights in a garden are on at this time, should it be dark. */
  gardenLamps: boolean;
};

const scaled = (color: Rgb, by: number): Rgb => [color[0] * by, color[1] * by, color[2] * by];
const mixed = (a: Rgb, b: Rgb, share: number): Rgb => [0, 1, 2].map((k) => a[k] * (1 - share) + b[k] * share) as Rgb;
const sum = (a: Rgb, b: Rgb): Rgb => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** Brightness of cloud at a height against overhead. Broken clouds are lit from all around. */
export const cloudAt = (cover: number, up: number) => (cover < 1 ? 1 : (1 + 2 * up) / 3);

/** Garden lights go off before midnight and come back for early risers, minutes after midnight. */
const LAMPS_OFF = 23 * 60 + 45;
const LAMPS_BACK = 5 * 60 + 30;

export function skyAt(site: Site, moment: Moment): Sky {
  const sun = sunAt(site, moment);
  const cover = moment.sky === "clear" ? 0 : moment.sky === "partly" ? CLOUD_COVER : 1;
  const levels = daylightLevels(moment.sky, sun.altitude);
  const clearSky = clearLight(sun.altitude);

  // The blue between clouds is as bright as on a clear day; clouds give the rest.
  const shape = clearShape(sun.altitude);
  const light = new Float32Array(ROWS * COLUMNS * 3);
  const strength = cover === 1 ? 0 : clearSky.sky / shape.onGround;
  if (strength > 0) for (let i = 0; i < light.length; i += 1) light[i] = shape.dome[i] * strength;
  const night = scaled(NIGHT_TINT, DARK_NIGHT / Math.PI);
  for (let i = 0; i < light.length; i += 1) light[i] += night[i % 3];

  let cloudLux = cover > 0 ? Math.max(0.2 * levels.sky, levels.sky - (1 - cover) * clearSky.sky) / cover : 0;
  let cloudTint: Rgb = CLOUD_TINT;
  const cloudGlow = { color: CLOUD_TINT, share: 0 };
  if (cover > 0 && cover < 1) {
    // The low sun colors broken clouds, from below even when it has just set.
    cloudGlow.share = 0.4 * smooth(-7, -2, sun.altitude) * (1 - smooth(4, 25, sun.altitude));
    cloudGlow.color = clearLight(Math.max(1.5, sun.altitude)).tint;
    cloudTint = unitLuminance(mixed(CLOUD_TINT, cloudGlow.color, cloudGlow.share));
  }
  cloudLux += DARK_NIGHT;

  let beam: Beam | null = null;
  if (levels.direct > 0.5) beam = { lux: levels.direct, color: clearSky.tint, toward: skyDirection(sun, site.turn), moon: false };

  const opposite = fullMoon(sun);
  const moon = moment.moon && opposite.altitude > 0 && cover < 1 ? skyDirection(opposite, site.turn) : null;
  if (moment.moon && opposite.altitude > 0) {
    const moonlight = daylightLevels(moment.sky, opposite.altitude);
    if (!beam && moonlight.direct > 0) {
      beam = { lux: moonlight.direct * MOONLIGHT, color: unitLuminance(MOON_TINT), toward: skyDirection(opposite, site.turn), moon: true };
    }
    // The moon makes a sky like the sun's, only fainter. It is mirrored: the moon stands opposite.
    const byMoon = clearShape(opposite.altitude);
    const scale = (clearLight(opposite.altitude).sky / byMoon.onGround) * MOONLIGHT;
    for (let i = 0; i < ROWS; i += 1) {
      for (let j = 0; j < COLUMNS; j += 1) {
        const from = (i * COLUMNS + Math.round(columnOfAngle(180 - angleOfColumn(j)))) * 3;
        for (let k = 0; k < 3; k += 1) light[(i * COLUMNS + j) * 3 + k] += byMoon.dome[from + k] * scale;
      }
    }
    cloudLux += moonlight.sky * MOONLIGHT;
  }

  const clear: Dome = { rows: ROWS, columns: COLUMNS, light };
  const cloud = scaled(cloudTint, cloudLux / (Math.PI * (cover < 1 ? 1 : 7 / 9)));
  const skylight = sum(scaled(onGround(clear), 1 - cover), scaled(cloudTint, cloudLux * cover));
  const daylight = beam ? sum(skylight, scaled(beam.color, beam.lux * Math.max(0, beam.toward[1]))) : skylight;
  return {
    sun,
    sunHeading: (((sun.azimuth - site.turn) % 360) + 360) % 360,
    beam,
    moon,
    clear,
    cover,
    cloud,
    cloudGlow,
    skylight,
    daylight,
    ground: [0, 1, 2].map((k) => (daylight[k] * GROUND[k]) / Math.PI) as Rgb,
    gardenLamps: moment.time >= LAMPS_BACK && moment.time < LAMPS_OFF,
  };
}

/**
 * Light comes into a window from three parts of the outdoors: up from the ground,
 * flat from the lower sky, which reaches deep into a room, and steeply from the
 * upper sky. Each is solved once for a room; time and weather only change how
 * strong they are.
 */
export const BANDS = ["ground", "low", "high"] as const;
export type Band = (typeof BANDS)[number];

/** How much a direction belongs to a band, by the sine of its height. For every direction they add up to 1. */
export function bandShare(band: Band, up: number) {
  if (band === "ground") return up < 0 ? 1 : 0;
  if (up < 0) return 0;
  const high = Math.min(1, Math.max(0, (Math.asin(Math.min(1, up)) / RAD - 8) / 52));
  return band === "high" ? high : 1 - high;
}

/** Share of light that clear glass lets through at an angle, against straight on (Bryan and Clear's formula). */
export const throughGlass = (cos: number) => Math.min(1, 1.018 * cos * (1 + Math.max(0, 1 - cos * cos) ** 1.5));

/** Light that a window facing a direction gets from each band, lux on the glass, with what the glass holds back at a slant taken off. */
export function windowLight(sky: Sky, facing: number): Record<Band, Rgb> {
  const turn = (sky.sunHeading - facing) * RAD;
  const part = (band: "low" | "high") => {
    const weight = (up: number, angle: number) => {
      const cos = Math.sqrt(1 - up * up) * Math.cos(turn + angle);
      return cos > 0 ? cos * throughGlass(cos) * bandShare(band, up) : 0;
    };
    const blue = gather(sky.clear, weight);
    const white = gather(EVEN, (up, angle) => weight(up, angle) * cloudAt(sky.cover, up));
    return sum(scaled(blue, 1 - sky.cover), [0, 1, 2].map((k) => white[k] * sky.cloud[k] * sky.cover) as Rgb);
  };
  return { ground: scaled(sky.ground, EVEN_BELOW), low: part("low"), high: part("high") };
}

const EVEN: Dome = { rows: ROWS, columns: COLUMNS, light: new Float32Array(ROWS * COLUMNS * 3).fill(1) };
/** Light on a window from an even ground of brightness 1: half of all that is in front of it. */
const EVEN_BELOW = gather(EVEN, (up, angle) => {
  const cos = Math.sqrt(1 - up * up) * Math.cos(angle);
  return cos > 0 ? cos * throughGlass(cos) : 0;
})[1];
