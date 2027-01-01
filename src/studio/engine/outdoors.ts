/**
 * The view outside at a moment: the calculated sky with clouds, stars and moon,
 * and in front of it the garden in the light of that moment. One picture all the
 * way around, for the live view, the ray tracer and the exports alike.
 */
import { cloudAt, columnOfAngle, rowOfHeight, type Sky } from "../daylight/sky";
import { luminanceOf, unitLuminance, type Rgb } from "../photometry/color";
import { DEGREE, GARDEN_HEIGHT, GARDEN_WIDTH, HORIZON, type GardenMaps } from "./garden";

const RAD = Math.PI / 180;

export type OutdoorPicture = {
  width: number;
  height: number;
  /** RGBA in sRGB, bottom row first, as graphics cards and the ray tracer want it. */
  pixels: Uint8ClampedArray<ArrayBuffer>;
  /** What white in the picture stands for, cd/m2. */
  white: number;
};

/** Light level outdoors at which garden lights come on, and at which they are fully on, lux. */
const LAMPS_FROM = 60;
const LAMPS_FULL = 8;
/** Brightness of a garden lamp's white, cd/m2. */
const LAMP_WHITE = 6;
const STAR_WHITE = 0.3;
/** Share of light that the lightest leaves and paths send back; the painted garden is as light as it can be. */
const LIGHTEST = 0.55;
/** The garden in the sun was painted lighter than the one under clouds. This makes it the same garden. */
const SUNLIT = 0.72;
/** A usual piece of the painted garden next to the lightest. */
const TYPICAL = 0.3;
/** How much the garden counts next to the sky for what is shown as white by day. */
const GARDEN_COUNTS = 0.4;
/** The moon looks bigger than it is. */
const MOON_SIZE = 0.42;

const CLOUD_GRAY: Rgb = [0.98, 1, 1.05];
const CLOUD_WIDTH = 1024;
const CLOUD_ROWS = 256;
let clouds: Uint8Array | null = null;

/** Soft noise from 0 to 1 that repeats after `wrap` steps to the side. */
function noise(x: number, y: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const at = (i: number, j: number) => {
    let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  };
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  return (at(xi, yi) * (1 - u) + at(xi + 1, yi) * u) * (1 - v) + (at(xi, yi + 1) * (1 - u) + at(xi + 1, yi + 1) * u) * v;
}

/** How thick the clouds are in each direction: flat below, piled up, and smaller toward the horizon. */
function cloudMap() {
  if (clouds) return clouds;
  clouds = new Uint8Array(CLOUD_WIDTH * CLOUD_ROWS);
  for (let row = 0; row < CLOUD_ROWS; row += 1) {
    const height = (90 * (row + 0.5)) / CLOUD_ROWS;
    // Where the line of sight meets a layer of cloud; the constant keeps it finite at the horizon.
    const far = Math.cos(height * RAD) / (Math.sin(height * RAD) + 0.12);
    for (let x = 0; x < CLOUD_WIDTH; x += 1) {
      const turn = (2 * Math.PI * (x + 0.5)) / CLOUD_WIDTH;
      let px = Math.cos(turn) * far * 1.7 + 40;
      let py = Math.sin(turn) * far * 1.7 + 40;
      let value = 0;
      let strength = 0.5;
      for (let octave = 0; octave < 5; octave += 1) {
        value += noise(px, py) * strength;
        px = px * 2.03 + 17.1;
        py = py * 2.03 + 9.7;
        strength *= 0.5;
      }
      clouds[row * CLOUD_WIDTH + x] = Math.min(255, value * 263);
    }
  }
  return clouds;
}

const smooth = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Linear light from sRGB bytes, and the other way around in 4096 steps. */
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
const BYTES = Uint8Array.from({ length: 4097 }, (_, i) => Math.round(255 * (i / 4096 <= 0.0031308 ? (i / 4096) * 12.92 : 1.055 * (i / 4096) ** (1 / 2.4) - 0.055)));

/** Compass direction in the room's own axes that a column of the picture shows, and the column that shows a direction. */
const headingAt = (u: number) => (0.75 - u) * 360;
export const columnAt = (heading: number, width: number) => ((((0.75 - heading / 360) % 1) + 1) % 1) * width;

/** Brightness of a usual piece of the lower sky, as seen straight out of the windows. Close to the sun it is far brighter. */
function middling(sky: Sky): number {
  let total = 0;
  let count = 0;
  for (const height of [4, 10, 18, 28, 40]) {
    const row = Math.round(rowOfHeight(height));
    for (let angle = 15; angle < 180; angle += 30) {
      const at = (row * sky.clear.columns + Math.round(columnOfAngle(angle))) * 3;
      const { light } = sky.clear;
      const seen = (1 - sky.cover) * luminanceOf([light[at], light[at + 1], light[at + 2]]) + sky.cover * luminanceOf(sky.cloud) * cloudAt(sky.cover, Math.sin(height * RAD));
      total += Math.log(Math.max(1e-9, seen));
      count += 1;
    }
  }
  return Math.exp(total / count);
}

/** In the dark the eye sees hardly any color, and that bluish. */
const NIGHT_EYE: Rgb = unitLuminance([0.5, 0.78, 1.45]);
const NIGHT_LEAST_COLOR = 0.25;

function seenByNight(color: Rgb, dark: number): Rgb {
  const light = luminanceOf(color);
  const kept = 1 - dark * (1 - NIGHT_LEAST_COLOR);
  return [0, 1, 2].map((k) => color[k] * kept + light * NIGHT_EYE[k] * (1 - kept)) as Rgb;
}

/** How the eye takes in the outdoors at a moment. */
function eyeAt(sky: Sky) {
  const skylight = luminanceOf(sky.skylight);
  const lamps = sky.gardenLamps ? 1 - smooth(Math.log(LAMPS_FULL), Math.log(LAMPS_FROM), Math.log(Math.max(1e-6, skylight))) : 0;
  const dark = 1 - smooth(-1, 1.9, Math.log10(Math.max(1e-6, skylight)));
  // White is well above the average; by night it is the garden's lamps. By day the garden counts too:
  // under white clouds it would be as dark as in the evening, though it is far brighter than any room.
  const typical = middling(sky);
  const green = (LIGHTEST * TYPICAL * luminanceOf(sky.daylight)) / Math.PI;
  const counts = GARDEN_COUNTS * smooth(Math.log(50), Math.log(3000), Math.log(Math.max(1e-6, skylight)));
  const white = 1.8 * typical ** (1 - counts) * green ** counts + 0.35 * LAMP_WHITE * lamps;
  // The eye makes up for darkness: next to lamps, faint things are lifted against bright ones.
  const lift = 1 - 0.38 * lamps * (1 - smooth(-1, 3, Math.log10(Math.max(1e-6, skylight))));
  return { skylight, lamps, dark, white, lift };
}

/** Share of white that something is shown with. Bright parts are rolled off together, so that a sunset stays orange. */
function shownWith(peak: number, lift: number) {
  const lifted = lift < 1 ? peak ** lift : peak;
  return lifted < 0.65 ? lifted : 1 - 0.35 * Math.exp((0.65 - lifted) / 0.35);
}

/** Tells how a matt surface with this much light on it, lux, would look in the picture outdoors, whose white is 1. */
export function outdoorTones(sky: Sky) {
  const { dark, white, lift } = eyeAt(sky);
  return (color: Rgb, lux: Rgb): Rgb => {
    const seen = seenByNight(color.map((share, k) => (share * lux[k]) / Math.PI) as Rgb, dark);
    const peak = Math.max(...seen) / white;
    return peak > 0 ? (seen.map((value) => (value * shownWith(peak, lift)) / (peak * white)) as Rgb) : [0, 0, 0];
  };
}

/** `step` 2 or 4 makes a picture of half or a quarter of the size, for while the time is being changed. */
export function composeOutdoors(garden: GardenMaps, sky: Sky, step: 1 | 2 | 4 = 1): OutdoorPicture {
  const width = GARDEN_WIDTH / step;
  const height = GARDEN_HEIGHT / step;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const { skylight, lamps, dark, white, lift } = eyeAt(sky);
  const stars = (1 - smooth(Math.log(0.015), Math.log(0.4), Math.log(Math.max(1e-6, skylight)))) * (1 - sky.cover) ** 2;
  const starlight = stars * Math.min(STAR_WHITE, 0.55 * white);

  const sunny = sky.beam !== null && sky.beam.lux > 1e-4;
  const sunMap = sunny ? garden.sun : null;
  const skyMap = garden.sky;
  const lampMap = lamps > 0 || stars > 0 ? garden.lamps : null;
  const cloudy = sky.cover > 0 ? cloudMap() : null;

  // Each column's place in the sky's table, and how much the sun lights the front of trees there.
  const column = new Uint16Array(width);
  const columnShare = new Float32Array(width);
  const front = new Float32Array(width);
  const cloudColumn = new Uint16Array(width);
  const beamHeading = sky.beam ? (Math.atan2(sky.beam.toward[0], -sky.beam.toward[2]) / RAD + 360) % 360 : 0;
  for (let x = 0; x < width; x += 1) {
    const heading = headingAt((x + 0.5) / width);
    const away = Math.abs(((((heading - sky.sunHeading) % 360) + 540) % 360) - 180);
    const at = Math.min(sky.clear.columns - 1.001, columnOfAngle(away));
    column[x] = Math.floor(at);
    columnShare[x] = at - column[x];
    front[x] = 0.3 + 0.7 * ((1 - Math.cos((heading - beamHeading) * RAD)) / 2);
    cloudColumn[x] = Math.floor(((((heading / 360) % 1) + 1) % 1) * CLOUD_WIDTH) % CLOUD_WIDTH;
  }

  const beam = seenByNight(sky.beam ? (sky.beam.color.map((value) => (LIGHTEST * SUNLIT * value * sky.beam!.lux) / Math.PI) as Rgb) : [0, 0, 0], dark);
  const up = sky.beam ? Math.max(0, sky.beam.toward[1]) : 0;
  const flat = Math.sqrt(1 - up * up);
  const even = seenByNight(sky.skylight.map((value) => (LIGHTEST * value) / Math.PI) as Rgb, dark);
  // Clouds around the low sun glow, those behind one's back are gray.
  const cloudColor = new Float32Array(width * 3);
  for (let x = 0; x < width; x += 1) {
    const heading = headingAt((x + 0.5) / width);
    const near = (1 + Math.cos((heading - sky.sunHeading) * RAD)) / 2;
    const { color, share } = sky.cloudGlow;
    const own = Math.min(0.65, share * (0.45 + 1.8 * near ** 3));
    const tint = unitLuminance([0, 1, 2].map((k) => CLOUD_GRAY[k] * (1 - own) + color[k] * own) as Rgb);
    const level = luminanceOf(sky.cloud) * (1 + (share / 0.4) * (0.9 * near ** 3 - 0.25));
    cloudColor.set(seenByNight(tint.map((value) => value * level) as Rgb, dark), x * 3);
  }
  const { light, columns } = sky.clear;
  const line = new Float32Array(columns * 3);
  const found: Rgb = [0, 0, 0];

  for (let y = 0; y < height; y += 1) {
    const source = y * step;
    const above = (HORIZON - source - step / 2) / DEGREE;
    const skyHeight = Math.min(89.9, Math.max(0, above));
    const row = Math.min(sky.clear.rows - 1.001, rowOfHeight(skyHeight));
    const low = Math.floor(row) * columns * 3;
    const share = row - Math.floor(row);
    for (let k = 0; k < line.length; k += 1) line[k] = light[low + k] * (1 - share) + light[low + columns * 3 + k] * share;
    if (dark > 0) for (let k = 0; k < line.length; k += 3) line.set(seenByNight([line[k], line[k + 1], line[k + 2]], dark), k);
    const cloudRow = Math.min(CLOUD_ROWS - 1, Math.floor((skyHeight / 90) * CLOUD_ROWS)) * CLOUD_WIDTH;
    const cloudLevel = cloudAt(sky.cover, Math.sin(skyHeight * RAD));
    // Clouds far away are lost in haze.
    const cloudClear = smooth(1, 12, skyHeight);
    // What stands upright is lit from the side, the lawn from above.
    const lying = smooth(-0.5, -5, above);
    const target = (height - 1 - y) * width * 4;

    for (let x = 0; x < width; x += 1) {
      const from = (source * GARDEN_WIDTH + x * step) * 4;
      const covered = skyMap[from + 3] / 255;
      found[0] = 0;
      found[1] = 0;
      found[2] = 0;
      if (covered < 1) {
        const at = column[x] * 3;
        const t = columnShare[x];
        let density = 0;
        let thick = 0;
        if (cloudy) {
          const value = cloudy[cloudRow + cloudColumn[x]] / 255;
          density = sky.cover === 1 ? 1 : smooth(0.44, 0.62, value) * (0.35 + 0.65 * cloudClear);
          thick = sky.cover === 1 ? 1.1 - 0.35 * value : 1.2 - 0.5 * smooth(0.5, 0.85, value);
        }
        const star = starlight > 0 && covered === 0 ? starlight * (1 - density) : 0;
        for (let k = 0; k < 3; k += 1) {
          const blue = line[at + k] * (1 - t) + line[at + 3 + k] * t;
          const behind = blue * (1 - density) + cloudColor[x * 3 + k] * cloudLevel * thick * density + (star > 0 ? LINEAR[lampMap![from + k]] * star : 0);
          found[k] = behind * (1 - covered);
        }
      }
      if (covered > 0) {
        const onto = up * lying + (flat * front[x] + 0.35 * up) * (1 - lying);
        // The garden's own colors fade in the dark too.
        const gray = dark > 0 ? luminanceOf([LINEAR[skyMap[from]], LINEAR[skyMap[from + 1]], LINEAR[skyMap[from + 2]]]) * dark * (1 - NIGHT_LEAST_COLOR) : 0;
        const color = 1 - dark * (1 - NIGHT_LEAST_COLOR);
        for (let k = 0; k < 3; k += 1) {
          let value = (LINEAR[skyMap[from + k]] * color + gray) * even[k];
          if (sunMap) value += (LINEAR[sunMap[from + k]] * color + gray) * beam[k] * onto;
          if (lamps > 0) value += LINEAR[lampMap![from + k]] * LAMP_WHITE * lamps;
          found[k] += value * covered;
        }
      }
      const peak = Math.max(found[0], found[1], found[2]) / white;
      if (peak > 0) {
        const gain = (shownWith(peak, lift) / (peak * white)) * 4096;
        pixels[target + x * 4] = BYTES[Math.floor(found[0] * gain)];
        pixels[target + x * 4 + 1] = BYTES[Math.floor(found[1] * gain)];
        pixels[target + x * 4 + 2] = BYTES[Math.floor(found[2] * gain)];
      }
      pixels[target + x * 4 + 3] = 255;
    }
  }
  if (sky.moon) paintMoon(pixels, width, height, sky.moon, garden.sky, step);
  return { width, height, pixels, white };
}

function paintMoon(pixels: Uint8ClampedArray, width: number, height: number, toward: [number, number, number], garden: Uint8ClampedArray, step: number) {
  const heading = Math.atan2(toward[0], -toward[2]) / RAD;
  const up = Math.asin(Math.min(1, toward[1])) / RAD;
  const cx = columnAt(heading, width);
  const cy = (HORIZON - up * DEGREE) / step;
  const radius = (MOON_SIZE * DEGREE) / step;
  const stretch = 1 / Math.max(0.2, Math.cos(up * RAD));
  for (let y = Math.max(0, Math.floor(cy - radius * 5)); y <= Math.min(height - 1, cy + radius * 5); y += 1) {
    for (let dx = -Math.ceil(radius * 5 * stretch); dx <= radius * 5 * stretch; dx += 1) {
      const x = (((Math.round(cx) + dx) % width) + width) % width;
      const away = Math.hypot((Math.round(cx) + dx - cx) / stretch, y + 0.5 - cy) / radius;
      const glow = smooth(1.35, 0.75, away) + 0.22 * Math.max(0, 1 - away / 5) ** 2;
      const covered = garden[(y * step * GARDEN_WIDTH + x * step) * 4 + 3] / 255;
      const strength = glow * (1 - covered);
      const at = ((height - 1 - y) * width + x) * 4;
      for (let k = 0; k < 3; k += 1) pixels[at + k] = Math.max(pixels[at + k], pixels[at + k] + (([255, 250, 232] as const)[k] - pixels[at + k]) * Math.min(1, strength));
    }
  }
}
