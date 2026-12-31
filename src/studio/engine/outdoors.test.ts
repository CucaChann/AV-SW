import { describe, expect, it } from "vitest";
import { DEFAULT_SITE } from "../daylight/daylight";
import { skyAt } from "../daylight/sky";
import type { Moment } from "../model/types";
import { DEGREE, GARDEN_HEIGHT, GARDEN_WIDTH, HORIZON, type GardenMaps, type Painted } from "./garden";
import { columnAt, composeOutdoors, type OutdoorPicture } from "./outdoors";

/** A garden without canvas: half-gray lawn below the horizon, and lamps that shine on all of it. */
function plainGarden(): GardenMaps {
  const picture = (color: [number, number, number], alpha: number): Painted => {
    const data = new Uint8ClampedArray(GARDEN_WIDTH * GARDEN_HEIGHT * 4);
    for (let y = HORIZON; y < GARDEN_HEIGHT; y += 1) for (let x = 0; x < GARDEN_WIDTH; x += 1) data.set([...color, alpha], (y * GARDEN_WIDTH + x) * 4);
    return data;
  };
  return { sun: picture([188, 188, 188], 255), sky: picture([188, 188, 188], 255), lamps: picture([255, 200, 120], 255) };
}

const garden = plainGarden();
const at = (time: number, more: Partial<Moment> = {}, step: 1 | 2 | 4 = 4) => composeOutdoors(garden, skyAt(DEFAULT_SITE, { day: 265, time, sky: "clear", moon: false, ...more }), step);

/** Color at a height above the horizon and a compass direction. The bottom row comes first. */
function seen({ width, height, pixels }: OutdoorPicture, up: number, heading: number) {
  const x = Math.min(width - 1, Math.floor(columnAt(heading, width)));
  const y = height - 1 - Math.round(((HORIZON - up * DEGREE) * height) / GARDEN_HEIGHT);
  const i = (y * width + x) * 4;
  return [pixels[i], pixels[i + 1], pixels[i + 2]];
}
const light = (color: number[]) => color.reduce((sum, value) => sum + value, 0);

describe("the view outside", () => {
  it("is the same picture at every size", () => {
    const [large, half, small] = ([1, 2, 4] as const).map((step) => at(12 * 60, {}, step));
    expect([large.width, half.width, small.width]).toEqual([GARDEN_WIDTH, GARDEN_WIDTH / 2, GARDEN_WIDTH / 4]);
    expect(half.white).toBe(large.white);
    for (const [up, heading] of [[40, 0], [10, 90], [25, 300], [-20, 45]]) {
      const [a, b, c] = [large, half, small].map((picture) => seen(picture, up, heading));
      for (let k = 0; k < 3; k += 1) {
        expect(Math.abs(a[k] - b[k])).toBeLessThan(4);
        expect(Math.abs(a[k] - c[k])).toBeLessThan(8);
      }
    }
  });

  it("goes from blue by day over a glow in the west to a dark night", () => {
    const [noon, dusk, night] = [at(12 * 60 + 50), at(19 * 60 + 10), at(22 * 60 + 30)];
    const zenith = seen(noon, 45, 0);
    expect(zenith[2]).toBeGreaterThan(zenith[0] + 20);
    // The sun has set in the west: warm there, blue in the east.
    const [west, east] = [seen(dusk, 2, 272), seen(dusk, 2, 92)];
    expect(west[0] / west[2]).toBeGreaterThan(east[0] / east[2]);
    expect(light(west)).toBeGreaterThan(light(east));
    // White stands for less and less light.
    expect(noon.white).toBeGreaterThan(dusk.white * 100);
    expect(dusk.white).toBeGreaterThan(night.white);
  });

  it("lights the garden from the evening until late", () => {
    const lawn = (time: number) => seen(at(time), -20, 180);
    const evening = lawn(22 * 60);
    expect(evening[0]).toBeGreaterThan(evening[2] + 60);
    // By day lamps don't show, and at two in the morning they are off.
    const noon = lawn(12 * 60);
    expect(Math.abs(noon[0] - noon[2])).toBeLessThan(40);
    const late = lawn(2 * 60);
    expect(late[2]).toBeGreaterThanOrEqual(late[0]);
  });

  it("shows clouds and the full moon where they are", () => {
    const covered = at(12 * 60, { sky: "overcast" });
    const gray = seen(covered, 45, 0);
    expect(Math.max(...gray) - Math.min(...gray)).toBeLessThan(25);
    const sky = skyAt(DEFAULT_SITE, { day: 265, time: 60, sky: "clear", moon: true });
    const [x, y, z] = sky.moon!;
    const heading = (Math.atan2(x, -z) * 180) / Math.PI;
    const up = (Math.asin(y) * 180) / Math.PI;
    const night = composeOutdoors(garden, sky, 1);
    // Nothing in the picture is brighter than the moon.
    const disc = light(seen(night, up, heading));
    expect(disc).toBeGreaterThan(690);
    for (const away of [20, 90, 200]) expect(light(seen(night, up, heading + away))).toBeLessThan(disc - 60);
  });

  it("has no seam where its ends meet", () => {
    const picture = at(18 * 60, {}, 2);
    const { width, height, pixels } = picture;
    for (let y = 0; y < height; y += 7) {
      for (let k = 0; k < 3; k += 1) expect(Math.abs(pixels[y * width * 4 + k] - pixels[(y * width + width - 1) * 4 + k])).toBeLessThan(6);
    }
  });
});
